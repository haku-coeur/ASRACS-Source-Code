/*
  SG90_Servo.ino  (ESP32, two servos facing each other)
  Bench test for the two SG90 180-degree positional servos that face each
  other on the ASRACS pitch shaft. You give a pitch (degrees from level);
  both servos get it, and because they face each other the right servo is
  sent the mirrored pulse so the two turn the shaft the same way.

  Board:   ESP32 Dev Module (ESP32 core 3.x)
  Library: ESP32Servo by Kevin Harrington (Library Manager)

  Serial Monitor: 115200 baud, line ending "Newline"
    -30 .. 30   move to that pitch (degrees from level) and hold it
    c           centre: move back to level (pitch 0) and hold
    n5, n-5     move by that many degrees from the current target
    s           step through the pitches in PRESETS[]
    x           stop: signals off, both servos go limp
    L1500       set the left servo's level pulse in us (1000-2000)
    R1500       set the right servo's level pulse in us (1000-2000)
  At power-up both servos stay limp until you send a command. Moves are
  ramped at SPEED_DPS so the two servos stay in step.

  Wiring (see SG90_Servo_Schematic.svg)
    ESP32 GPIO27  -> left SG90 orange (J2)
    ESP32 GPIO13  -> right SG90 orange (J3)
    ESP32 5V/VIN (USB 5 V) -> both SG90 red
    Both SG90 brown -> ESP32 GND
    Power the ESP32 from a USB port or charger that gives 1 A or more. If
    it resets when the servos move (brownout), the supply is too weak.

  Setting the level pulses (two servos that disagree push against each
  other, strain and get hot)
    1. Take both horns off the shaft, upload, and type 0. Both servos go
       to their level pulse (1500 us to start with).
    2. Fit each horn as close to level as the spline teeth allow.
    3. With only the left horn on the shaft, adjust L until the model is level.
    4. Fit the right horn and adjust R until it sits on the shaft without
       pushing (no buzzing, no strain). Copy both values into the settings.
    If a positive pitch lowers the nose, swap LEFT_SIGN and RIGHT_SIGN.
*/

#include <ESP32Servo.h>

// ---------- Settings ----------
const int LEFT_PIN  = 27;            // J2, left servo signal
const int RIGHT_PIN = 13;            // J3, right servo signal

int leftLevelUs  = 1500;             // pulse that holds the model level, left servo
int rightLevelUs = 1500;             // the same for the right servo
const int LEFT_SIGN  = +1;           // the servos face each other, so a pitch
const int RIGHT_SIGN = -1;           // needs opposite rotations

const float US_PER_DEG   = 10.5;     // SG90: about (2400 - 500) us / 180 deg
const float LIMIT_DEG    = 30;       // pitch limit (the stops are at about +/-35)
const float SPEED_DPS    = 15;       // how fast the pitch moves, degrees per second
const int   MIN_PULSE_US = 500;
const int   MAX_PULSE_US = 2500;

// Pitches to step through with 's', in degrees from level. Edit freely.
const int PRESETS[] = {0, 15, 30, 15, 0, -15, -30, -15};
const uint8_t PRESET_COUNT = sizeof(PRESETS) / sizeof(PRESETS[0]);
const unsigned long HOLD_MS = 1500;  // time to hold each preset
const unsigned long RAMP_MS = 20;    // one update per 50 Hz servo frame

// ---------- State ----------
Servo leftServo, rightServo;
bool  active   = false;              // signals on
bool  stepping = false;              // working through PRESETS[]
float target   = 0;                  // pitch to move to
float current  = 0;                  // pitch being sent now; ramps toward target
uint8_t nextPreset = 0;
unsigned long lastRampMs = 0, arrivedMs = 0;

// Pulse for one servo at a pitch.
int pulseFor(int levelUs, int sign, float pitch) {
  long us = lroundf(levelUs + sign * pitch * US_PER_DEG);
  return constrain(us, MIN_PULSE_US, MAX_PULSE_US);
}

void writePitch(float pitch) {
  leftServo.writeMicroseconds(pulseFor(leftLevelUs, LEFT_SIGN, pitch));
  rightServo.writeMicroseconds(pulseFor(rightLevelUs, RIGHT_SIGN, pitch));
}

void report() {
  Serial.printf("Pitch %+.1f deg  (L %d us, R %d us)\n", current,
                pulseFor(leftLevelUs, LEFT_SIGN, current),
                pulseFor(rightLevelUs, RIGHT_SIGN, current));
}

void printHelp() {
  Serial.println("Commands (Newline line ending):");
  Serial.printf("  %d..%d  pitch in degrees from level, then hold\n",
                -(int)LIMIT_DEG, (int)LIMIT_DEG);
  Serial.println("  c        centre: back to level (pitch 0)");
  Serial.println("  n5 n-5   move by that many degrees");
  Serial.println("  s        step through the presets");
  Serial.println("  x        stop: signals off, servos limp");
  Serial.println("  L1500    left level pulse in us (1000-2000)");
  Serial.println("  R1500    right level pulse in us (1000-2000)");
}

// Signals on, holding the current pitch.
void engage() {
  if (active) return;
  leftServo.setPeriodHertz(50);
  rightServo.setPeriodHertz(50);
  leftServo.attach(LEFT_PIN, MIN_PULSE_US, MAX_PULSE_US);
  rightServo.attach(RIGHT_PIN, MIN_PULSE_US, MAX_PULSE_US);
  writePitch(current);
  active = true;
  lastRampMs = millis();
  Serial.print("Servos on. ");
  report();
}

// Signals off and pins held LOW: both servos go limp.
void release() {
  leftServo.detach();
  rightServo.detach();
  pinMode(LEFT_PIN, OUTPUT);
  digitalWrite(LEFT_PIN, LOW);
  pinMode(RIGHT_PIN, OUTPUT);
  digitalWrite(RIGHT_PIN, LOW);
  active = false;
  stepping = false;
  target = current;
  Serial.println("Stopped: servos limp.");
}

// Reads a whole number such as 15, -30 or 1500. Returns false for anything else.
bool parseNumber(const String &text, long &value) {
  unsigned int start = (text.length() > 0 && (text[0] == '-' || text[0] == '+')) ? 1 : 0;
  if (text.length() == start || text.length() > 6) return false;
  for (unsigned int i = start; i < text.length(); i++) {
    if (!isDigit(text[i])) return false;
  }
  value = text.toInt();
  return true;
}

// Handles one line typed into the Serial Monitor.
void handleSerial() {
  if (!Serial.available()) return;

  String input = Serial.readStringUntil('\n');
  input.trim();
  if (input.length() == 0) return;

  char cmd = toupper(input[0]);
  long value;

  if (input.equalsIgnoreCase("x")) {
    release();
  } else if (input.equalsIgnoreCase("c")) {
    engage();
    stepping = false;
    target = 0;
    Serial.println("Centring: target pitch +0 deg");
  } else if (cmd == 'N' && parseNumber(input.substring(1), value)) {
    engage();
    stepping = false;
    target = constrain(target + value, -LIMIT_DEG, LIMIT_DEG);
    Serial.printf("Target pitch %+.1f deg\n", target);
  } else if (input.equalsIgnoreCase("s")) {
    engage();
    stepping = true;
    Serial.println("Stepping through the presets.");
  } else if ((cmd == 'L' || cmd == 'R') && parseNumber(input.substring(1), value)) {
    if (value < 1000 || value > 2000) {
      Serial.println("A level pulse must be 1000-2000 us.");
      return;
    }
    if (cmd == 'L') leftLevelUs = value;
    else rightLevelUs = value;
    if (active) writePitch(current);
    Serial.printf("Level pulses: L %d us, R %d us\n", leftLevelUs, rightLevelUs);
  } else if (parseNumber(input, value) && value >= -LIMIT_DEG && value <= LIMIT_DEG) {
    engage();
    stepping = false;
    target = value;
    Serial.printf("Target pitch %+ld deg\n", value);
  } else {
    printHelp();
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(LEFT_PIN, OUTPUT);         // no signal yet: both servos limp
  digitalWrite(LEFT_PIN, LOW);
  pinMode(RIGHT_PIN, OUTPUT);
  digitalWrite(RIGHT_PIN, LOW);
  Serial.println("SG90 pair test. The servos stay limp until you send a command.");
  printHelp();
}

void loop() {
  handleSerial();

  unsigned long now = millis();
  if (!active || now - lastRampMs < RAMP_MS) return;
  float step = SPEED_DPS * (now - lastRampMs) / 1000.0f;
  lastRampMs = now;

  if (current != target) {
    current = (current < target) ? fminf(current + step, target)
                                 : fmaxf(current - step, target);
    writePitch(current);
    if (current == target) {
      arrivedMs = now;
      report();
    }
  } else if (stepping && now - arrivedMs >= HOLD_MS) {
    target = PRESETS[nextPreset];
    nextPreset = (nextPreset + 1) % PRESET_COUNT;
  }
}
