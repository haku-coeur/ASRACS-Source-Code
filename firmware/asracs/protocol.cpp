#include "protocol.h"
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <cerrno>

namespace asracs {
bool LineReader::push(char ch) {
  if (ch == '\n') {
    bool valid = !overflow_;
    buffer_[length_] = 0;
    length_ = 0;
    overflowEvent_ = overflow_;
    overflow_ = false;
    pendingCR_ = false;
    return valid;
  }
  if (overflow_) return false;
  if (pendingCR_) { overflow_=true; return false; }
  if (ch == '\r') { pendingCR_=true; return false; }
  if (ch < 32 || ch > 126) { overflow_=true; return false; }
  if (length_ >= 96) { overflow_ = true; return false; }
  buffer_[length_++] = ch;
  return false;
}
static bool uintField(const char* s, uint32_t& v, uint32_t maxValue=65535) {
  if (!*s) return false;
  if (s[0]=='0' && s[1]) return false;
  uint32_t n = 0;
  for (; *s; ++s) {
    if (*s < '0' || *s > '9') return false;
    uint32_t digit=static_cast<uint32_t>(*s-'0');
    if (digit>maxValue || n>(maxValue-digit)/10) return false;   // no unsigned wrap for small limits
    n=n*10+digit;
  }
  v = n;
  return true;
}
static bool floatField(const char* s, float low, float high, float& v) {
  if (!*s) return false;
  // Decimal ASCII only; strtof alone also accepts whitespace, hex and infinity.
  const char* p=s;
  if (*p=='-' || *p=='+') ++p;
  bool digit=false;
  while (*p>='0' && *p<='9') { digit=true; ++p; }
  if (*p=='.') { ++p; while (*p>='0' && *p<='9') { digit=true; ++p; } }
  if (!digit) return false;
  if (*p=='e' || *p=='E') {
    ++p; if (*p=='+' || *p=='-') ++p;
    bool exponent=false;
    while (*p>='0' && *p<='9') { exponent=true; ++p; }
    if (!exponent) return false;
  }
  if (*p) return false;
  errno = 0;
  char* end = nullptr;
  float n = std::strtof(s, &end);
  if (errno || end == s || *end || !std::isfinite(n) || n < low || n > high) return false;
  v = n;
  return true;
}
static const char BENCH_CAL[] = "BENCH_CAL_UNCOUPLED";
// BENCH_CAL_UNCOUPLED            mode 0, id 0 (typed by hand)
// BENCH_CAL_UNCOUPLED,id[,mode]  from the dashboard
static ParseError parseBenchCal(const char* rest, Command& out) {
  Command candidate; candidate.verb='A';
  out = candidate;
  if (!*rest) return ParseError::NONE;
  if (*rest != ',') return ParseError::VERB;
  char copy[97]; std::strncpy(copy, rest+1, sizeof(copy)-1); copy[sizeof(copy)-1]=0;
  char* mode = std::strchr(copy, ',');
  if (mode) { *mode = 0; ++mode; if (std::strchr(mode, ',')) return ParseError::FRAME; }
  uint32_t id;
  if (!uintField(copy, id) || id == 0) return ParseError::ID;
  candidate.id = static_cast<uint16_t>(id);
  out = candidate;
  if (mode) {
    uint32_t m;
    if (!uintField(mode, m, 3)) return ParseError::RANGE;
    candidate.mode = static_cast<uint8_t>(m);
  }
  out = candidate;
  return ParseError::NONE;
}
ParseError parseCommand(const char* line, Command& out) {
  if (!line) return ParseError::FRAME;
  size_t len = std::strlen(line);
  if (len < 3 || len > 96) return ParseError::FRAME;
  if (std::strncmp(line, BENCH_CAL, sizeof(BENCH_CAL)-1) == 0)
    return parseBenchCal(line + sizeof(BENCH_CAL)-1, out);
  char copy[97]; std::memcpy(copy, line, len+1);
  // Split generously so a retired or unknown verb is reported as VERB.
  const char* fields[9] = {};
  int count = 0;
  fields[count++] = copy;
  for (size_t i=0; i<len; ++i) if (copy[i] == ',') {
    copy[i] = 0;
    if (count == 9) return ParseError::FRAME;
    fields[count++] = &copy[i+1];
  }
  if (std::strlen(fields[0]) != 1) return ParseError::VERB;
  const char verb = fields[0][0];
  const char* verbs = "QPCSXGL";
  if (!std::strchr(verbs, verb) || verb == 0) return ParseError::VERB;
  if (count < 2) return ParseError::FRAME;
  uint32_t id;
  if (!uintField(fields[1], id) || id == 0) return ParseError::ID;
  const int expected = verb == 'L' ? 4 : (verb == 'S' || verb == 'G') ? 3 : 2;
  if (count != expected) return ParseError::FRAME;
  Command candidate; candidate.verb=verb; candidate.id=static_cast<uint16_t>(id);
  out = candidate;
  if (verb == 'L') {
    uint32_t cursor, requested;
    if (!uintField(fields[2],cursor,UINT32_MAX) ||
        !uintField(fields[3],requested,16)) return ParseError::RANGE;
    candidate.cursor=cursor;
    candidate.count=static_cast<uint8_t>(requested);
  }
  // S accepts any physically meaningful pitch; the drive clamps it to the
  // rig's +/-30 degree limit. G is the ramp speed in deg/s (1..60).
  if (verb == 'S' && !floatField(fields[2], -90, 90, candidate.value)) return ParseError::RANGE;
  if (verb == 'G' && !floatField(fields[2], 1, 60, candidate.value)) return ParseError::RANGE;
  out = candidate;
  return ParseError::NONE;
}
}
