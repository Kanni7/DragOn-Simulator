// Blink an LED and report each change on the serial monitor.
// The LED is driven by the pin state, not by the serial text:
// delete the Serial lines and it still blinks.

const int LED_PIN = 13;
const unsigned long DELAY_MS = 500;

void setup() {
  Serial.begin(115200);
  pinMode(LED_PIN, OUTPUT);
  Serial.println("Blink started");
}

void loop() {
  digitalWrite(LED_PIN, HIGH);
  Serial.println("LED on");
  delay(DELAY_MS);

  digitalWrite(LED_PIN, LOW);
  Serial.println("LED off");
  delay(DELAY_MS);
}
