// Arduino C++ code generator for the blocks in ./blocks.mjs and the Blockly
// blocks the toolbox uses (if, loops, maths, logic, text, variables, functions).
//
// Variables have no type in Blockly, so each one gets the C++ type of what is
// stored in it: text -> String, a fraction or a division -> float,
// true/false -> bool, other numbers -> long.

const ORDER = {
  ATOMIC: 0, POSTFIX: 1, UNARY: 2, MULTIPLICATIVE: 3, ADDITIVE: 4, RELATIONAL: 6, EQUALITY: 7,
  LOGICAL_AND: 11, LOGICAL_OR: 12, CONDITIONAL: 13, ASSIGNMENT: 14, NONE: 99,
};

const RESERVED = [
  // C++
  'alignas,alignof,and,and_eq,asm,auto,bitand,bitor,bool,break,case,catch,char,class,compl,const,constexpr,const_cast,continue,',
  'decltype,default,delete,do,double,dynamic_cast,else,enum,explicit,export,extern,false,float,for,friend,goto,if,inline,int,long,',
  'mutable,namespace,new,noexcept,not,not_eq,nullptr,operator,or,or_eq,private,protected,public,register,reinterpret_cast,return,',
  'short,signed,sizeof,static,static_assert,static_cast,struct,switch,template,this,throw,true,try,typedef,typeid,typename,union,',
  'unsigned,using,virtual,void,volatile,while,xor,xor_eq,main,',
  // Arduino
  'setup,loop,String,byte,word,boolean,HIGH,LOW,INPUT,OUTPUT,INPUT_PULLUP,LED_BUILTIN,PI,HALF_PI,TWO_PI,DEG_TO_RAD,RAD_TO_DEG,',
  'pinMode,digitalWrite,digitalRead,analogRead,analogWrite,delay,delayMicroseconds,millis,micros,tone,noTone,pulseIn,',
  'shiftIn,shiftOut,random,randomSeed,map,constrain,abs,min,max,sq,sqrt,pow,round,ceil,floor,fmod,sin,cos,tan,log,log10,exp,',
  'bit,bitRead,bitWrite,bitSet,bitClear,lowByte,highByte,interrupts,noInterrupts,attachInterrupt,detachInterrupt,',
  'Serial,Serial1,Serial2,Serial3,Wire,SPI,EEPROM,Servo,DHT,DHT22,LiquidCrystal_I2C,Adafruit_NeoPixel,NEO_GRB,NEO_KHZ800,',
  'lcd,strip,playTone,readDistanceCm',
].join('');

const C_TYPE = { long: 'long', float: 'float', bool: 'bool', String: 'String' };
const DEFAULT_VALUE = { long: '0', float: '0', bool: 'false', String: '""' };
const isNumberLiteral = (code) => /^-?\d+(\.\d+)?$/.test(code);

// Types of values: 'long' | 'float' | 'bool' | 'String', or null while unknown.
function joinTypes(types) {
  const known = types.filter(Boolean);
  if (!known.length) return null;
  if (known.includes('String')) return 'String';
  if (known.includes('float')) return 'float';
  if (known.every((t) => t === 'bool')) return 'bool';
  return 'long';
}
const numeric = (types) => (types.includes('float') ? 'float' : 'long');

export function createArduinoGenerator(Blockly) {
  const { NameType } = Blockly.Names;

  class ArduinoGenerator extends Blockly.CodeGenerator {
    constructor() {
      super('Arduino');
      this.INDENT = '  ';
      this.addReservedWords(RESERVED);
    }

    init(workspace) {
      super.init(workspace);
      if (!this.nameDB_) this.nameDB_ = new Blockly.Names(this.RESERVED_WORDS_);
      else this.nameDB_.reset();
      this.nameDB_.setVariableMap(workspace.getVariableMap());
      this.nameDB_.populateVariables(workspace);
      this.nameDB_.populateProcedures(workspace);
      this.workspace = workspace;
      this.includes = new Map();
      this.globals = new Map();
      this.setups = new Map();
      this.functions = new Map();
      this.serial = false;
      this.program = null;
      const enabled = workspace.getAllBlocks(false).filter((b) => b.isEnabled());
      // Pins set up by a "set pin … as" block don't get an automatic pinMode().
      this.explicitModes = new Set(enabled.filter((b) => b.type === 'pin_mode').map((b) => b.getFieldValue('PIN')));
      const analogUsed = new Set(enabled.filter((b) => b.type === 'pin_analog_read').map((b) => b.getFieldValue('PIN')));
      this.seedPin = ['A3', 'A2', 'A1', 'A0'].find((p) => !analogUsed.has(p)) ?? 'A3';
      this.inferTypes(workspace, enabled);
      this.isInitialized = true;
    }

    // ---- types

    inferTypes(workspace, blocks) {
      this.varTypes = new Map();
      this.procTypes = new Map();
      const assigns = [];          // [variable id, value block or a type]
      const returns = [];          // [procedure name, value block]
      for (const b of blocks) {
        switch (b.type) {
          case 'variables_set':
            assigns.push([b.getFieldValue('VAR'), b.getInputTargetBlock('VALUE')]);
            break;
          case 'math_change':
            assigns.push([b.getFieldValue('VAR'), b.getInputTargetBlock('DELTA') ?? 'long']);
            break;
          case 'controls_for':
            for (const input of ['FROM', 'TO', 'BY']) assigns.push([b.getFieldValue('VAR'), b.getInputTargetBlock(input) ?? 'long']);
            break;
          case 'procedures_callnoreturn':
          case 'procedures_callreturn': {
            const def = Blockly.Procedures.getDefinition(b.getProcedureCall(), workspace);
            def?.getVarModels().forEach((model, i) => assigns.push([model.getId(), b.getInputTargetBlock(`ARG${i}`)]));
            break;
          }
          case 'procedures_defreturn':
            returns.push([b.getFieldValue('NAME'), b.getInputTargetBlock('RETURN')]);
            break;
          case 'procedures_ifreturn': {
            let def = b.getSurroundParent();
            while (def && def.type !== 'procedures_defreturn') def = def.getSurroundParent();
            if (def && b.hasReturnValue_) returns.push([def.getFieldValue('NAME'), b.getInputTargetBlock('VALUE')]);
            break;
          }
          default:
        }
      }
      // Repeat until nothing changes: a variable's type can depend on another's.
      for (let pass = 0; pass < 10; pass++) {
        let changed = false;
        const update = (map, key, type) => {
          if (type && map.get(key) !== type) { map.set(key, type); changed = true; }
        };
        const byVar = new Map();
        for (const [id, value] of assigns) {
          const types = byVar.get(id) ?? [];
          types.push(typeof value === 'string' ? value : this.exprType(value, true));
          byVar.set(id, types);
        }
        for (const [id, types] of byVar) update(this.varTypes, id, joinTypes(types));
        const byProc = new Map();
        for (const [name, value] of returns) byProc.set(name, [...(byProc.get(name) ?? []), this.exprType(value, true)]);
        for (const [name, types] of byProc) update(this.procTypes, name, joinTypes(types));
        if (!changed) break;
      }
    }

    varType(id) {
      return this.varTypes.get(id) ?? 'long';
    }

    // The type of the value a block gives; `partial` returns null when not known yet.
    exprType(b, partial = false) {
      if (!b) return partial ? null : 'long';
      const child = (name) => this.exprType(b.getInputTargetBlock(name), partial);
      switch (b.type) {
        case 'math_number':
          return Number.isInteger(Number(b.getFieldValue('NUM'))) ? 'long' : 'float';
        case 'math_arithmetic': {
          const op = b.getFieldValue('OP');
          if (op === 'DIVIDE' || op === 'POWER') return 'float';
          return numeric([child('A'), child('B')]);
        }
        case 'math_single':
          return ['ABS', 'NEG'].includes(b.getFieldValue('OP')) ? numeric([child('NUM')]) : 'float';
        case 'math_modulo':
          return numeric([child('DIVIDEND'), child('DIVISOR')]);
        case 'math_constrain':
          return numeric([child('VALUE'), child('LOW'), child('HIGH')]);
        case 'math_round': case 'math_random_int': case 'math_map':
        case 'text_length': case 'pin_analog_read': case 'arduino_millis': case 'serial_read_number': case 'sound_note':
        case 'colour_pick': case 'colour_rgb':
          return 'long';
        case 'sensor_dht': case 'sensor_distance':
          return 'float';
        case 'logic_compare': case 'logic_operation': case 'logic_negate': case 'logic_boolean':
        case 'pin_digital_read': case 'pin_button': case 'serial_available':
          return 'bool';
        case 'text': case 'text_join': case 'serial_read_text':
          return 'String';
        case 'variables_get':
          return this.varTypes.get(b.getFieldValue('VAR')) ?? (partial ? null : 'long');
        case 'procedures_callreturn':
          return this.procTypes.get(b.getProcedureCall()) ?? (partial ? null : 'long');
        default:
          return partial ? null : 'long';
      }
    }

    // ---- helpers for block generators

    value(b, name, order, fallback = '0') {
      return this.valueToCode(b, name, order) || fallback;
    }

    typeOf(b, name) {
      return this.exprType(b.getInputTargetBlock(name));
    }

    // A value as a String object (for joining and comparing text).
    asString(b, name) {
      const target = b.getInputTargetBlock(name);
      if (!target) return 'String("")';
      if (this.exprType(target) === 'String' && target.type !== 'text') return this.value(b, name, ORDER.POSTFIX);
      return `String(${this.value(b, name, ORDER.NONE)})`;
    }

    // A value for print(): true/false print as words.
    printable(b, name) {
      if (!b.getInputTargetBlock(name)) return '""';
      if (this.typeOf(b, name) === 'bool') return `${this.value(b, name, ORDER.CONDITIONAL)} ? "true" : "false"`;
      return this.value(b, name, ORDER.NONE);
    }

    pin(b, name = 'PIN') {
      return b.getFieldValue(name);
    }

    autoMode(pin, mode) {
      if (!this.explicitModes.has(pin)) this.setups.set(`pin:${pin}`, [`pinMode(${pin}, ${mode});`]);
    }

    useSerial() {
      this.serial = true;
    }

    useLcd() {
      if (this.globals.has('lcd')) return;
      this.includes.set('lcd', '#include <LiquidCrystal_I2C.h>');
      this.globals.set('lcd', 'LiquidCrystal_I2C lcd(0x27, 16, 2);');
      this.setups.set('lcd', ['lcd.init();', 'lcd.backlight();']);
    }

    useStrip() {
      if (this.globals.has('strip')) return;
      this.includes.set('neopixel', '#include <Adafruit_NeoPixel.h>');
      this.globals.set('strip', 'Adafruit_NeoPixel strip(16, 6, NEO_GRB + NEO_KHZ800);');
      this.setups.set('strip', ['strip.begin();', 'strip.show();']);
    }

    // ---- assembling the sketch

    scrub_(block, code, thisOnly) {
      const comment = block.getCommentText?.();
      if (comment && !block.outputConnection) code = this.prefixLines(`${comment}\n`, '// ') + code;
      const next = block.nextConnection?.targetBlock();
      return code + (thisOnly ? '' : this.blockToCode(next));
    }

    scrubNakedValue(line) {
      return `${line};\n`;
    }

    finish() {
      const lines = ['// Made with blocks in REL Simulator: change the blocks, this code is rebuilt from them.'];
      if (!this.program) lines.push('// Drag the "when Arduino starts / repeat forever" block from Arduino to begin.');
      lines.push('');
      if (this.includes.size) lines.push(...this.includes.values(), '');
      const variables = this.workspace.getVariableMap().getAllVariables().map((model) => {
        const type = this.varType(model.getId());
        return `${C_TYPE[type]} ${this.getVariableName(model.getId())} = ${DEFAULT_VALUE[type]};`;
      });
      if (this.globals.size || variables.length) lines.push(...this.globals.values(), ...variables, '');
      for (const fn of this.functions.values()) lines.push(fn);
      const setup = [
        ...(this.serial ? ['Serial.begin(9600);'] : []),
        ...[...this.setups.values()].flat(),
      ].map((l) => this.INDENT + l);
      lines.push('void setup() {', ...setup);
      if (this.program?.setup) lines.push(this.program.setup.replace(/\n$/, ''));
      lines.push('}', '', 'void loop() {');
      if (this.program?.loop) lines.push(this.program.loop.replace(/\n$/, ''));
      lines.push('}', '');
      super.finish('');
      this.nameDB_.reset();
      return lines.join('\n');
    }
  }

  const gen = new ArduinoGenerator();
  const f = gen.forBlock;

  // ---- Arduino
  f.arduino_program = (b, g) => {
    g.program = { setup: g.statementToCode(b, 'SETUP'), loop: g.statementToCode(b, 'LOOP') };
    return null;
  };
  f.arduino_wait_ms = (b, g) => `delay(${g.value(b, 'MS', ORDER.NONE)});\n`;
  f.arduino_wait_s = (b, g) => {
    const s = g.value(b, 'S', ORDER.MULTIPLICATIVE);
    return isNumberLiteral(s) ? `delay(${Math.round(Number(s) * 1000)});\n` : `delay(${s} * 1000L);\n`;
  };
  f.arduino_millis = () => ['millis()', ORDER.POSTFIX];

  // ---- Pins
  f.pin_digital_write = (b, g) => {
    const pin = g.pin(b);
    g.autoMode(pin, 'OUTPUT');
    return `digitalWrite(${pin}, ${b.getFieldValue('STATE')});\n`;
  };
  f.pin_digital_read = (b, g) => [`digitalRead(${g.pin(b)}) == HIGH`, ORDER.EQUALITY];
  f.pin_button = (b, g) => {
    const pin = g.pin(b);
    g.autoMode(pin, 'INPUT_PULLUP');
    return [`digitalRead(${pin}) == LOW`, ORDER.EQUALITY];
  };
  f.pin_analog_read = (b, g) => [`analogRead(${g.pin(b)})`, ORDER.POSTFIX];
  f.pin_analog_write = (b, g) => `analogWrite(${g.pin(b)}, ${g.value(b, 'VALUE', ORDER.NONE)});\n`;
  f.pin_mode = (b, g) => `pinMode(${g.pin(b)}, ${b.getFieldValue('MODE')});\n`;

  // ---- Control
  f.controls_if = (b, g) => {
    let code = '';
    let n = 0;
    do {
      const cond = g.value(b, `IF${n}`, ORDER.NONE, 'false');
      code += `${n ? ' else ' : ''}if (${cond}) {\n${g.statementToCode(b, `DO${n}`)}}`;
      n++;
    } while (b.getInput(`IF${n}`));
    if (b.getInput('ELSE')) code += ` else {\n${g.statementToCode(b, 'ELSE')}}`;
    return `${code}\n`;
  };
  f.controls_ifelse = f.controls_if;
  f.controls_repeat_ext = (b, g) => {
    const times = g.value(b, 'TIMES', ORDER.RELATIONAL);
    const i = g.nameDB_.getDistinctName('i', NameType.VARIABLE);
    const branch = g.statementToCode(b, 'DO');
    if (isNumberLiteral(times)) {
      const type = Math.abs(Number(times)) <= 32767 ? 'int' : 'long';
      return `for (${type} ${i} = 0; ${i} < ${times}; ${i}++) {\n${branch}}\n`;
    }
    const n = g.nameDB_.getDistinctName('repeats', NameType.VARIABLE);
    return `for (long ${i} = 0, ${n} = ${g.value(b, 'TIMES', ORDER.ASSIGNMENT)}; ${i} < ${n}; ${i}++) {\n${branch}}\n`;
  };
  f.controls_whileUntil = (b, g) => {
    const until = b.getFieldValue('MODE') === 'UNTIL';
    const cond = until ? `!${g.value(b, 'BOOL', ORDER.UNARY, 'false')}` : g.value(b, 'BOOL', ORDER.NONE, 'false');
    return `while (${cond}) {\n${g.statementToCode(b, 'DO')}}\n`;
  };
  f.controls_for = (b, g) => {
    const id = b.getFieldValue('VAR');
    const v = g.getVariableName(id);
    const from = g.value(b, 'FROM', ORDER.ASSIGNMENT);
    const to = g.value(b, 'TO', ORDER.ASSIGNMENT);
    const by = g.value(b, 'BY', ORDER.ASSIGNMENT, '1');
    const branch = g.statementToCode(b, 'DO');
    if ([from, to, by].every(isNumberLiteral)) {
      const up = Number(from) <= Number(to);
      const step = Math.abs(Number(by)) || 1;
      return `for (${v} = ${from}; ${v} ${up ? '<=' : '>='} ${to}; ${v} ${up ? '+=' : '-='} ${step}) {\n${branch}}\n`;
    }
    const type = C_TYPE[g.varType(id)] ?? 'long';
    const end = g.nameDB_.getDistinctName(`${v}_end`, NameType.VARIABLE);
    const step = g.nameDB_.getDistinctName(`${v}_step`, NameType.VARIABLE);
    return `{\n${g.INDENT}${v} = ${from};\n${g.INDENT}${type} ${end} = ${to};\n${g.INDENT}${type} ${step} = abs(${by});\n`
      + `${g.INDENT}if (${v} > ${end}) ${step} = -${step};\n`
      + `${g.INDENT}for (; ${step} >= 0 ? ${v} <= ${end} : ${v} >= ${end}; ${v} += ${step}) {\n${g.prefixLines(branch, g.INDENT)}${g.INDENT}}\n}\n`;
  };
  f.controls_flow_statements = (b) => (b.getFieldValue('FLOW') === 'BREAK' ? 'break;\n' : 'continue;\n');
  f.control_wait_until = (b, g) => `while (!${g.value(b, 'COND', ORDER.UNARY, 'false')}) {\n}\n`;

  // ---- Operators
  f.math_number = (b) => {
    const n = Number(b.getFieldValue('NUM'));
    const code = Number.isFinite(n) ? String(n) : '0';
    return [code, n < 0 ? ORDER.UNARY : ORDER.ATOMIC];
  };
  f.math_arithmetic = (b, g) => {
    const op = b.getFieldValue('OP');
    if (op === 'POWER') return [`pow(${g.value(b, 'A', ORDER.NONE)}, ${g.value(b, 'B', ORDER.NONE)})`, ORDER.POSTFIX];
    const types = [g.typeOf(b, 'A'), g.typeOf(b, 'B')];
    if (op === 'DIVIDE') {
      // Blocks divide like a calculator: 7 / 2 = 3.5.
      const a = g.value(b, 'A', ORDER.UNARY);
      const left = types.includes('float') ? a : isNumberLiteral(a) ? `${a}.0` : `(float)${a}`;
      return [`${left} / ${g.value(b, 'B', ORDER.MULTIPLICATIVE, '1')}`, ORDER.MULTIPLICATIVE];
    }
    const [symbol, order] = { ADD: ['+', ORDER.ADDITIVE], MINUS: ['-', ORDER.ADDITIVE], MULTIPLY: ['*', ORDER.MULTIPLICATIVE] }[op];
    let a = g.value(b, 'A', order);
    let c = g.value(b, 'B', order);
    // 1000 * 60 overflows a 16-bit int on the Arduino: make one whole-number literal a long.
    if (op === 'MULTIPLY' && !types.includes('float')) {
      if (/^\d+$/.test(a)) a += 'L';
      else if (/^\d+$/.test(c)) c += 'L';
    }
    return [`${a} ${symbol} ${c}`, order];
  };
  f.math_single = (b, g) => {
    const op = b.getFieldValue('OP');
    if (op === 'NEG') return [`-${g.value(b, 'NUM', ORDER.UNARY)}`, ORDER.UNARY];
    const x = g.value(b, 'NUM', ORDER.NONE);
    const fn = { ROOT: 'sqrt', ABS: 'abs', LN: 'log', LOG10: 'log10', EXP: 'exp' }[op];
    return [fn ? `${fn}(${x})` : `pow(10, ${x})`, ORDER.POSTFIX];
  };
  f.math_round = (b, g) => {
    const x = g.value(b, 'NUM', ORDER.NONE);
    const fn = { ROUND: 'round', ROUNDUP: 'ceil', ROUNDDOWN: 'floor' }[b.getFieldValue('OP')];
    return [`(long)${fn}(${x})`, ORDER.UNARY];
  };
  f.math_modulo = (b, g) => {
    if (g.exprType(b) === 'float') return [`fmod(${g.value(b, 'DIVIDEND', ORDER.NONE)}, ${g.value(b, 'DIVISOR', ORDER.NONE, '1')})`, ORDER.POSTFIX];
    return [`${g.value(b, 'DIVIDEND', ORDER.MULTIPLICATIVE)} % ${g.value(b, 'DIVISOR', ORDER.MULTIPLICATIVE, '1')}`, ORDER.MULTIPLICATIVE];
  };
  f.math_constrain = (b, g) => [
    `constrain(${g.value(b, 'VALUE', ORDER.NONE)}, ${g.value(b, 'LOW', ORDER.NONE)}, ${g.value(b, 'HIGH', ORDER.NONE)})`, ORDER.POSTFIX];
  f.math_random_int = (b, g) => {
    g.setups.set('random', [`randomSeed(analogRead(${g.seedPin}));`]);
    const to = g.value(b, 'TO', ORDER.ADDITIVE);
    const end = isNumberLiteral(to) ? String(Number(to) + 1) : `${to} + 1`;
    return [`random(${g.value(b, 'FROM', ORDER.NONE)}, ${end})`, ORDER.POSTFIX];
  };
  f.math_map = (b, g) => [
    `map(${['VALUE', 'FROM_LOW', 'FROM_HIGH', 'TO_LOW', 'TO_HIGH'].map((n) => g.value(b, n, ORDER.NONE)).join(', ')})`, ORDER.POSTFIX];
  f.logic_compare = (b, g) => {
    const op = { EQ: '==', NEQ: '!=', LT: '<', LTE: '<=', GT: '>', GTE: '>=' }[b.getFieldValue('OP')];
    const order = op === '==' || op === '!=' ? ORDER.EQUALITY : ORDER.RELATIONAL;
    if (g.typeOf(b, 'A') === 'String' || g.typeOf(b, 'B') === 'String') {
      return [`${g.asString(b, 'A')} ${op} ${g.asString(b, 'B')}`, order];
    }
    return [`${g.value(b, 'A', order)} ${op} ${g.value(b, 'B', order)}`, order];
  };
  f.logic_operation = (b, g) => {
    const and = b.getFieldValue('OP') === 'AND';
    const order = and ? ORDER.LOGICAL_AND : ORDER.LOGICAL_OR;
    return [`${g.value(b, 'A', order, 'false')} ${and ? '&&' : '||'} ${g.value(b, 'B', order, 'false')}`, order];
  };
  f.logic_negate = (b, g) => [`!${g.value(b, 'BOOL', ORDER.UNARY, 'true')}`, ORDER.UNARY];
  f.logic_boolean = (b) => [b.getFieldValue('BOOL') === 'TRUE' ? 'true' : 'false', ORDER.ATOMIC];

  // ---- Text
  f.text = (b) => [JSON.stringify(b.getFieldValue('TEXT')), ORDER.ATOMIC];
  f.text_join = (b, g) => {
    const parts = [];
    for (let i = 0; b.getInput(`ADD${i}`); i++) {
      if (!b.getInputTargetBlock(`ADD${i}`)) continue;
      const literal = b.getInputTargetBlock(`ADD${i}`).type === 'text';
      parts.push(parts.length === 0 ? g.asString(b, `ADD${i}`)
        : literal ? g.value(b, `ADD${i}`, ORDER.ATOMIC) : g.asString(b, `ADD${i}`));
    }
    if (!parts.length) return ['String("")', ORDER.POSTFIX];
    return [parts.join(' + '), parts.length > 1 ? ORDER.ADDITIVE : ORDER.POSTFIX];
  };
  f.text_length = (b, g) => [`${g.asString(b, 'VALUE')}.length()`, ORDER.POSTFIX];

  // ---- Variables
  f.variables_get = (b, g) => [g.getVariableName(b.getFieldValue('VAR')), ORDER.ATOMIC];
  f.variables_set = (b, g) => {
    const id = b.getFieldValue('VAR');
    const type = g.varType(id);
    let code = g.value(b, 'VALUE', ORDER.ASSIGNMENT, DEFAULT_VALUE[type]);
    if (type === 'String' && b.getInputTargetBlock('VALUE') && g.typeOf(b, 'VALUE') !== 'String') code = `String(${g.value(b, 'VALUE', ORDER.NONE)})`;
    return `${g.getVariableName(id)} = ${code};\n`;
  };
  f.math_change = (b, g) => {
    const id = b.getFieldValue('VAR');
    const delta = g.varType(id) === 'String' ? g.asString(b, 'DELTA') : g.value(b, 'DELTA', ORDER.ASSIGNMENT);
    return `${g.getVariableName(id)} += ${delta};\n`;
  };

  // ---- Functions
  const procedure = (b, g) => {
    const name = g.getProcedureName(b.getFieldValue('NAME'));
    const params = b.getVarModels().map((m) => `${C_TYPE[g.varType(m.getId())]} ${g.getVariableName(m.getId())}`);
    const returns = b.type === 'procedures_defreturn';
    const type = returns ? C_TYPE[g.procTypes.get(b.getFieldValue('NAME')) ?? 'long'] : 'void';
    let body = g.statementToCode(b, 'STACK');
    if (returns) body += `${g.INDENT}return ${g.value(b, 'RETURN', ORDER.NONE, DEFAULT_VALUE[g.procTypes.get(b.getFieldValue('NAME')) ?? 'long'])};\n`;
    g.functions.set(name, `${type} ${name}(${params.join(', ')}) {\n${body}}\n`);
    return null;
  };
  f.procedures_defnoreturn = procedure;
  f.procedures_defreturn = procedure;
  const call = (b, g) => {
    const def = Blockly.Procedures.getDefinition(b.getProcedureCall(), g.workspace);
    const models = def?.getVarModels() ?? [];
    const args = b.getVarModels().map((_, i) => {
      const paramType = models[i] ? g.varType(models[i].getId()) : 'long';
      if (paramType === 'String' && g.typeOf(b, `ARG${i}`) !== 'String') return g.asString(b, `ARG${i}`);
      return g.value(b, `ARG${i}`, ORDER.NONE, DEFAULT_VALUE[paramType]);
    });
    return `${g.getProcedureName(b.getProcedureCall())}(${args.join(', ')})`;
  };
  f.procedures_callnoreturn = (b, g) => `${call(b, g)};\n`;
  f.procedures_callreturn = (b, g) => [call(b, g), ORDER.POSTFIX];
  f.procedures_ifreturn = (b, g) => {
    const cond = g.value(b, 'CONDITION', ORDER.NONE, 'false');
    const ret = b.hasReturnValue_ ? `return ${g.value(b, 'VALUE', ORDER.NONE)};` : 'return;';
    return `if (${cond}) {\n${g.INDENT}${ret}\n}\n`;
  };

  // ---- Terminal
  f.serial_print = (b, g) => {
    g.useSerial();
    return `Serial.${b.getFieldValue('MODE') === 'LN' ? 'println' : 'print'}(${g.printable(b, 'TEXT')});\n`;
  };
  f.serial_available = (b, g) => { g.useSerial(); return ['Serial.available() > 0', ORDER.RELATIONAL]; };
  f.serial_read_text = (b, g) => { g.useSerial(); return ["Serial.readStringUntil('\\n')", ORDER.POSTFIX]; };
  f.serial_read_number = (b, g) => { g.useSerial(); return ["Serial.readStringUntil('\\n').toInt()", ORDER.POSTFIX]; };

  // ---- Sound
  f.sound_tone_for = (b, g) => {
    g.functions.set('playTone', 'void playTone(int pin, long frequency, long ms) {\n  tone(pin, frequency, ms);\n  delay(ms);\n}\n');
    return `playTone(${g.pin(b)}, ${g.value(b, 'FREQ', ORDER.NONE)}, ${g.value(b, 'MS', ORDER.NONE)});\n`;
  };
  f.sound_tone = (b, g) => `tone(${g.pin(b)}, ${g.value(b, 'FREQ', ORDER.NONE)});\n`;
  f.sound_stop = (b, g) => `noTone(${g.pin(b)});\n`;
  f.sound_note = (b) => [b.getFieldValue('NOTE'), ORDER.ATOMIC];

  // ---- Servo
  f.servo_write = (b, g) => {
    const pin = g.pin(b);
    const name = `servo_${pin}`;
    g.includes.set('servo', '#include <Servo.h>');
    g.globals.set(name, `Servo ${name};`);
    g.setups.set(name, [`${name}.attach(${pin});`]);
    return `${name}.write(${g.value(b, 'ANGLE', ORDER.NONE)});\n`;
  };

  // ---- LCD
  f.lcd_setup = (b, g) => {
    g.useLcd();
    const [cols, rows] = b.getFieldValue('SIZE').split('x');
    g.globals.set('lcd', `LiquidCrystal_I2C lcd(${b.getFieldValue('ADDR')}, ${cols}, ${rows});`);
    return '';
  };
  f.lcd_print = (b, g) => {
    g.useLcd();
    return `lcd.setCursor(${g.value(b, 'COL', ORDER.NONE)}, ${g.value(b, 'ROW', ORDER.NONE)});\nlcd.print(${g.printable(b, 'TEXT')});\n`;
  };
  f.lcd_clear = (b, g) => { g.useLcd(); return 'lcd.clear();\n'; };

  // ---- NeoPixels
  f.neopixel_setup = (b, g) => {
    g.useStrip();
    const count = Math.max(1, Math.round(Number(b.getFieldValue('COUNT')) || 1));
    g.globals.set('strip', `Adafruit_NeoPixel strip(${count}, ${g.pin(b)}, NEO_GRB + NEO_KHZ800);`);
    return '';
  };
  const colour = (b, g) => g.value(b, 'COLOUR', ORDER.NONE, 'strip.Color(0, 0, 0)');
  f.neopixel_set = (b, g) => { g.useStrip(); return `strip.setPixelColor(${g.value(b, 'INDEX', ORDER.NONE)}, ${colour(b, g)});\n`; };
  f.neopixel_fill = (b, g) => { g.useStrip(); return `strip.fill(${colour(b, g)});\n`; };
  f.neopixel_show = (b, g) => { g.useStrip(); return 'strip.show();\n'; };
  f.neopixel_clear = (b, g) => { g.useStrip(); return 'strip.clear();\nstrip.show();\n'; };
  f.neopixel_brightness = (b, g) => { g.useStrip(); return `strip.setBrightness(${g.value(b, 'VALUE', ORDER.NONE)});\n`; };
  f.colour_pick = (b, g) => { g.useStrip(); return [`strip.Color(${b.getFieldValue('COLOUR').split(',').join(', ')})`, ORDER.POSTFIX]; };
  f.colour_rgb = (b, g) => {
    g.useStrip();
    return [`strip.Color(${['R', 'G', 'B'].map((n) => g.value(b, n, ORDER.NONE)).join(', ')})`, ORDER.POSTFIX];
  };

  // ---- Sensors
  f.sensor_dht = (b, g) => {
    const pin = g.pin(b);
    const name = `dht_${pin}`;
    g.includes.set('dht', '#include <DHT.h>');
    g.globals.set(name, `DHT ${name}(${pin}, DHT22);`);
    g.setups.set(name, [`${name}.begin();`]);
    return [`${name}.${b.getFieldValue('WHAT') === 'H' ? 'readHumidity' : 'readTemperature'}()`, ORDER.POSTFIX];
  };
  f.sensor_distance = (b, g) => {
    g.functions.set('readDistanceCm', [
      'float readDistanceCm(int trigPin, int echoPin) {',
      '  pinMode(trigPin, OUTPUT);',
      '  pinMode(echoPin, INPUT);',
      '  digitalWrite(trigPin, LOW);',
      '  delayMicroseconds(2);',
      '  digitalWrite(trigPin, HIGH);',
      '  delayMicroseconds(10);',
      '  digitalWrite(trigPin, LOW);',
      '  // Sound travels 0.0343 cm per microsecond, there and back.',
      '  return pulseIn(echoPin, HIGH, 30000) * 0.0343 / 2;',
      '}',
      '',
    ].join('\n'));
    return [`readDistanceCm(${g.pin(b, 'TRIG')}, ${g.pin(b, 'ECHO')})`, ORDER.POSTFIX];
  };

  return gen;
}

// Blocks (Blockly's JSON save format) -> Arduino sketch, in a headless workspace.
export function codeFromBlocks(Blockly, generator, state) {
  const workspace = new Blockly.Workspace();
  try {
    Blockly.Events.disable();
    try {
      Blockly.serialization.workspaces.load(state ?? {}, workspace);
    } finally {
      Blockly.Events.enable();
    }
    return generator.workspaceToCode(workspace);
  } finally {
    workspace.dispose();
  }
}
