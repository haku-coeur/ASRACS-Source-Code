#include "flight_log.h"

namespace asracs {
void FlightLog::append(uint32_t ms,uint8_t kind,State state,uint32_t flags,
                       const Sample& raw,float pitch,float roll,
                       float targetDeg,uint16_t leftUs,uint16_t rightUs) {
  LogEntry& row=entries_[(next_-1)%CAPACITY];
  row.index=next_++;
  row.ms=ms;
  row.kind=kind;
  row.state=static_cast<uint8_t>(state);
  row.flags=flags;
  row.raw=raw;
  row.pitch=pitch;
  row.roll=roll;
  row.targetDeg=targetDeg;
  row.leftUs=leftUs;
  row.rightUs=rightUs;
  if (count_<CAPACITY) ++count_;
  else ++overwritten_;
}
bool FlightLog::read(uint32_t index,LogEntry& out) const {
  if (static_cast<uint32_t>(index-oldest())>=count_) return false;
  const LogEntry& row=entries_[(index-1)%CAPACITY];
  if (row.index!=index) return false;
  out=row;
  return true;
}
}
