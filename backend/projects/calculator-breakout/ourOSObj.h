#ifndef ourOSObj_h
#define ourOSObj_h

#include <lilOS.h>

enum  apps { homeApp = HOME_PANEL_ID, calcApp, breakoutApp, iconEditApp };

class ourOSObj : public lilOS {

   public:
           ourOSObj(void);
   virtual ~ourOSObj(void);
  
   virtual  bool        begin(void);                     // The hardware is online, do hookups.
   virtual  panel*      createPanel(int panelID);        // We need to write our own panel creation method.
   virtual  void        beep(void);                      // Only WE know how to make it beep.
   virtual  int         getTonePin(void);
            void        setBrightness(byte brightness);  // 0 for full bright 255 for off.
   virtual  const char* getSystemFolder(void);
   virtual  const char* getPanelName(int panelID);       // port: replaces getPanelFolder(); lilOS builds /system/appFiles/<name>/
};

#endif
