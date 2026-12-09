// Ported to the current Left Coast libraries (LC_GUITools, LC_lilOS 1.4, ...).
// The original Wokwi project used library snapshots that are no longer published.
// Changes are marked "port:".
#include <SD.h>
#include <adafruit_1947.h>            // port: was <adafruit_1947_Obj.h> and <screen.h>
#include "ourOSObj.h"
#include <blinker.h>

#define ADA_1947_SHIELD_SDCS  4       // port: no longer defined by the library (SD card CS on the Adafruit 1947 shield)

ourOSObj  ourOS;
blinker deadMan;

void setup() {
   
   Serial.begin(57600);                                           //  Fire up serial for debugging.
   screen = new adafruit_1947();                                  // port: was initScreen(ADAFRUIT_1947,ADA_1947_SHIELD_CS,PORTRAIT)
   if (!screen || !screen->begin()) {                             // Init screen.
      Serial.println("NO SCREEN!");                               // Screen init failed. Tell user.
      Serial.flush();                                             // Make sure the message gets out.
      while(true);                                                // Lock the process here.
   }
   screen->setRotation(PORTRAIT);
   if (!SD.begin(ADA_1947_SHIELD_SDCS)) {                         // With icons, we now MUST have an SD card.
      Serial.println("NO SD CARD!");                              // Tell user we have no SD card.
      Serial.flush();                                             // Make sure the message gets out.
      while(true);                                                // Lock the process here.
   }
   ourEventMgr.begin();                                           // Startup our event manager.
   ourOS.begin();                                                 // Boot OS manager.
   deadMan.setOnOff(true);
}


void loop() {     // During loop..
   
  idle();         // Idlers get their time.
  ourOS.loop();   // ourOS gets time to pass on to the current panel.
}
