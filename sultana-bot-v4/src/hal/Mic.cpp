#include "Mic.h"

#include <driver/i2s_std.h>
#include <math.h>

#include "../core/DebugLog.h"
#include "Board.h"

namespace Mic {

namespace {

// The microphone sends 24-bit samples left-justified in 32-bit slots.
// Shifting by 14 rather than 16 keeps 16 bits with 4x gain, the same
// scaling Waveshare's example uses; loud sounds are clipped.
constexpr int kSampleShift = 14;
constexpr size_t kChunk = 256;

i2s_chan_handle_t rx = nullptr;

int16_t toInt16(int32_t raw) {
  const int32_t v = raw >> kSampleShift;
  if (v > 32767) return 32767;
  if (v < -32768) return -32768;
  return (int16_t)v;
}

}  // namespace

bool begin() {
  if (rx) return true;

  i2s_chan_config_t chanCfg = I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_1, I2S_ROLE_MASTER);
  if (i2s_new_channel(&chanCfg, nullptr, &rx) != ESP_OK) {
    LOG_ERR("mic: i2s channel alloc failed");
    rx = nullptr;
    return false;
  }

  const i2s_std_clk_config_t clk = I2S_STD_CLK_DEFAULT_CONFIG(kSampleRate);
  i2s_std_slot_config_t slot =
      I2S_STD_PHILIPS_SLOT_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_32BIT, I2S_SLOT_MODE_MONO);
  slot.slot_mask = I2S_STD_SLOT_RIGHT;  // the board straps the mic to the right channel
  i2s_std_config_t cfg = {};
  cfg.clk_cfg = clk;
  cfg.slot_cfg = slot;
  cfg.gpio_cfg.mclk = I2S_GPIO_UNUSED;
  cfg.gpio_cfg.bclk = (gpio_num_t)Board::kMicSck;
  cfg.gpio_cfg.ws = (gpio_num_t)Board::kMicWs;
  cfg.gpio_cfg.dout = I2S_GPIO_UNUSED;
  cfg.gpio_cfg.din = (gpio_num_t)Board::kMicSd;
  if (i2s_channel_init_std_mode(rx, &cfg) != ESP_OK || i2s_channel_enable(rx) != ESP_OK) {
    LOG_ERR("mic: i2s init failed");
    i2s_del_channel(rx);
    rx = nullptr;
    return false;
  }
  LOG_INFO("mic: running at %u Hz", (unsigned)kSampleRate);
  return true;
}

void end() {
  if (!rx) return;
  i2s_channel_disable(rx);
  i2s_del_channel(rx);
  rx = nullptr;
}

bool running() { return rx != nullptr; }

size_t read(int16_t* out, size_t maxSamples, uint32_t timeoutMs) {
  if (!rx || !out) return 0;
  int32_t raw[kChunk];
  size_t done = 0;
  while (done < maxSamples) {
    const size_t want = (maxSamples - done) < kChunk ? (maxSamples - done) : kChunk;
    size_t bytes = 0;
    i2s_channel_read(rx, raw, want * sizeof(int32_t), &bytes, pdMS_TO_TICKS(timeoutMs));
    const size_t got = bytes / sizeof(int32_t);
    for (size_t i = 0; i < got; ++i) out[done + i] = toInt16(raw[i]);
    done += got;
    if (got < want) break;
  }
  return done;
}

float level(uint16_t windowMs) {
  if (!rx) return 0.0f;
  const size_t total = (size_t)kSampleRate * windowMs / 1000;
  int16_t buf[kChunk];
  double sumSquares = 0.0;
  size_t count = 0;
  while (count < total) {
    const size_t want = (total - count) < kChunk ? (total - count) : kChunk;
    const size_t got = read(buf, want, 100);
    if (got == 0) break;
    for (size_t i = 0; i < got; ++i) sumSquares += (double)buf[i] * (double)buf[i];
    count += got;
  }
  if (count == 0) return 0.0f;
  return (float)(sqrt(sumSquares / (double)count) / 32768.0);
}

}  // namespace Mic
