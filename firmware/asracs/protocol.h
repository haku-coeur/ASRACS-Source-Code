#pragma once
#include <cstddef>
#include <cstdint>

namespace asracs {
// Protocol v6 host commands (docs/PROTOCOL.md):
//   Q query, P heartbeat, C IMU calibration (switch open),
//   BENCH_CAL_UNCOUPLED[,id[,mode]] servo calibration (switch closed; mode 0
//   both, 1 left only, 2 right only, 3 pair speed; parsed as verb 'A'),
//   S target pitch, X stop servos, G servo speed, L read the RAM log.
// Servo calibration spins the servos, so it is never started at boot and
// has no single-letter shortcut: only this explicit word starts it.
struct Command {
  char verb = 0;
  uint16_t id = 0;
  uint32_t cursor = 0;
  uint8_t count = 0;
  float value = 0;     // S: target pitch in degrees; G: ramp speed in deg/s
  uint8_t mode = 0;    // A: calibration mode 0..3
};
enum class ParseError { NONE, FRAME, ID, VERB, RANGE };
ParseError parseCommand(const char* line, Command& out);
// Bounded byte stream. A long line is discarded through LF; CRLF is accepted.
class LineReader {
 public:
  // Returns true only for one complete, non-overflowed line.
  bool push(char ch);
  const char* line() const { return buffer_; }
  bool takeOverflow() { bool v = overflowEvent_; overflowEvent_ = false; return v; }
 private:
  char buffer_[97] = {};
  uint8_t length_ = 0;
  bool overflow_ = false;
  bool pendingCR_ = false;
  bool overflowEvent_ = false;
};
}
