#pragma once
#include "core.h"
namespace asracs {
bool loadCalibration(Calibration& data);
bool saveCalibration(const Calibration& data);
bool loadServoCalibration(ServoCalibration& data);
bool saveServoCalibration(const ServoCalibration& data);
}
