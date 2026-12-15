/*
 * Tiny firmware used by the ELF parser integration test and as a real
 * firmware sample for Pulse Studio.  It intentionally contains no tracing or
 * debug protocol code: all variables are ordinary globals.
 */
#include <stdint.h>

typedef struct {
    float roll_deg;
    float pitch_deg;
    float yaw_deg;
} imu_sample_t;

typedef struct {
    float target_rpm;
    float speed_rpm;
    float current_a;
    float kp;
    float ki;
    float kd;
    uint16_t adc_raw[8];
} motor_state_t;

typedef enum {
    MODE_IDLE = 0,
    MODE_TRACK = 1,
    MODE_BRAKE = 2,
} control_mode_t;

volatile imu_sample_t imu = { 1.25f, -2.5f, 37.0f };
volatile motor_state_t motor = { 1450.0f, 0.0f, 0.0f, 0.84f, 0.012f, 0.0036f, { 2048, 2049, 2050, 2051, 2052, 2053, 2054, 2055 } };
volatile control_mode_t control_mode = MODE_TRACK;
volatile float temperature_c = 36.5f;
volatile uint32_t loop_count = 0;
volatile int32_t encoder_delta = 0;
volatile uint8_t enabled = 1;

static volatile float local_filter_state = 0.0f;

void _start(void)
{
    for (;;) {
        loop_count++;
        motor.speed_rpm += (motor.target_rpm - motor.speed_rpm) * 0.001f;
        local_filter_state = motor.speed_rpm * 0.5f;
    }
}
