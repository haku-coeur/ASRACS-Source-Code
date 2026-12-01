#pragma once
#include "core.h"
namespace asracs {
bool initImu();
Sample readImu();
// True once after five consecutive failed reads (bus recovered, re-init tried).
bool takeImuFault();
// Last WHO_AM_I answer (-1 = the chip never answered on 0x68 or 0x69) and its address.
int imuWhoAmI();
uint8_t imuAddress();
}
