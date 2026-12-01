#pragma once
#include <cstdint>

namespace asracs {
// Rate limit for recovery attempts such as re-initializing a failed sensor.
// The first attempt after a success is immediate; later attempts wait at
// least intervalMs, so a missing device cannot consume each scheduler tick.
class RetryGate {
 public:
  explicit RetryGate(uint32_t intervalMs) : interval_(intervalMs) {}
  bool attempt(uint32_t ms) {
    if (pending_ && uint32_t(ms-last_)<interval_) return false;
    pending_=true;
    last_=ms;
    ++attempts_;
    return true;
  }
  void succeeded() { pending_=false; }
  uint32_t attempts() const { return attempts_; }
 private:
  uint32_t interval_, last_=0, attempts_=0;
  bool pending_=false;
};
}
