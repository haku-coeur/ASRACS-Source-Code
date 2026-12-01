#pragma once
#include "core.h"
#include <cstdint>

namespace asracs {
struct LogEntry {
  uint32_t index=0, ms=0, flags=0;
  uint8_t kind=0, state=0;
  Sample raw;
  float pitch=0, roll=0, targetDeg=0;
  uint16_t leftUs=0, rightUs=0;   // 0 = no signal
};
class FlightLog {
 public:
  static constexpr uint16_t CAPACITY=256;
  void append(uint32_t ms,uint8_t kind,State state,uint32_t flags,
              const Sample& raw,float pitch,float roll,
              float targetDeg,uint16_t leftUs,uint16_t rightUs);
  bool read(uint32_t index,LogEntry& out) const;
  uint32_t oldest() const { return next_-count_; }
  uint32_t next() const { return next_; }
  uint16_t count() const { return count_; }
  uint32_t overwritten() const { return overwritten_; }
 private:
  LogEntry entries_[CAPACITY] = {};
  uint32_t next_=1, overwritten_=0;
  uint16_t count_=0;
};
}
