#include "ourOSObj.h"
#include <rpnCalc.h>
#include <breakout.h>
#include <iconEdit.h>
#include "homeScr.h"

#define BEEP_PIN     14                      // The digital pin choosen for the beeper.
#define SCREEN_PIN   25                      // The ananlog pin choosen for the screen backlight.
char systemFolder[]  = "/system/";           // Where we decided to store the system folder on our SD card.


// **************************************
// ************** ourOSObj **************
// **************************************


ourOSObj::ourOSObj(void)
   : lilOS() { }


ourOSObj::~ourOSObj(void) {  }


// The hardware is online, do hookups.
bool ourOSObj::begin(void) {
   
   pinMode(BEEP_PIN, OUTPUT);       // Setup The beeper pin.
   digitalWrite(BEEP_PIN, HIGH);    // Means off.
   return lilOS::begin();           // Return result of the inherited
}


// We need to write our own panel creation method.
panel* ourOSObj::createPanel(int panelID) {
   
   panel* result;
   
   beep();
   switch (panelID) {
      case homeApp      : result = new homeScr();             break;
      case calcApp      : result = new rpnCalc(panelID);      break;   // port: constructors take only the panel ID now
      case iconEditApp  : result = new iconEdit(panelID);     break;
      case breakoutApp  : result = new breakout(panelID);     break;
      default           : result = NULL;
   }
   return(result);
}


// Only WE know how to make it beep.
void ourOSObj::beep(void) { tone(BEEP_PIN, 750,20); }


// Here's the pin if you want to use it yourself.
int ourOSObj::getTonePin(void) {return BEEP_PIN; }


// And how to control the screen brightness.
void ourOSObj::setBrightness(byte brightness) { analogWrite(SCREEN_PIN,brightness); }


const char* ourOSObj::getSystemFolder(void) { return systemFolder; }


// port: the app folder names under /system/appFiles/ (each holds <name>.bmp, its icon).
const char* ourOSObj::getPanelName(int panelID) {
     
   switch (panelID) {
      case calcApp      : return "rpnCalc";
      case iconEditApp  : return "iconEdit";
      case breakoutApp  : return "breakout";
      default           : return "";
   }
}
