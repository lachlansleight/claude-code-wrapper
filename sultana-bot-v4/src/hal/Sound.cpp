#include "Sound.h"

#include <driver/i2s_std.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include <freertos/task.h>
#include <math.h>

#include "../core/DebugLog.h"
#include "Board.h"

namespace Sound {

namespace {

// Format taken from Waveshare's example for this DAC: it has no MCLK pin
// and derives its clock from BCLK, which this format is known to satisfy.
constexpr uint32_t kSampleRate = 44100;
constexpr size_t kBlockFrames = 256;

// Linear fade at the start and end of every note.
constexpr uint32_t kFadeMs = 4;
// Peak output at 100% volume, as a fraction of full scale.
constexpr float kFullScale = 0.7f;

constexpr uint16_t kPipHz = 1760;
constexpr uint16_t kPipMs = 35;

struct Tune {
  Note notes[kMaxNotes];
  uint8_t count;
};

i2s_chan_handle_t tx = nullptr;
QueueHandle_t tuneQueue = nullptr;
bool started = false;
volatile bool playing = false;
volatile uint8_t volumePct = 50;

void synthTask(void*) {
  static int16_t block[kBlockFrames * 2];  // stereo, interleaved
  Tune tune = {};
  uint8_t noteIdx = 0;
  uint32_t framesIntoNote = 0;
  float phase = 0.0f;
  bool active = false;

  for (;;) {
    // Idle: sleep until a tune arrives. Busy: take a new one if it is there.
    Tune incoming;
    if (xQueueReceive(tuneQueue, &incoming, active ? 0 : portMAX_DELAY) == pdTRUE) {
      tune = incoming;
      noteIdx = 0;
      framesIntoNote = 0;
      phase = 0.0f;
      active = tune.count > 0;
      playing = active;
      if (!active) continue;
    }

    const float gain = kFullScale * 32767.0f * (float)volumePct / 100.0f;
    const uint32_t fadeFrames = kSampleRate * kFadeMs / 1000;

    for (size_t i = 0; i < kBlockFrames; ++i) {
      int16_t sample = 0;
      if (active) {
        const Note& note = tune.notes[noteIdx];
        const uint32_t noteFrames = (uint32_t)note.durationMs * kSampleRate / 1000;
        if (note.freqHz != 0 && framesIntoNote < noteFrames) {
          float env = 1.0f;
          const uint32_t fromEnd = noteFrames - framesIntoNote;
          if (framesIntoNote < fadeFrames) env = (float)framesIntoNote / (float)fadeFrames;
          if (fromEnd < fadeFrames) env = fminf(env, (float)fromEnd / (float)fadeFrames);
          sample = (int16_t)(sinf(phase) * gain * env);
          phase += 2.0f * (float)M_PI * (float)note.freqHz / (float)kSampleRate;
          if (phase > 2.0f * (float)M_PI) phase -= 2.0f * (float)M_PI;
        }
        if (++framesIntoNote >= noteFrames) {
          framesIntoNote = 0;
          phase = 0.0f;
          if (++noteIdx >= tune.count) active = false;
        }
      }
      block[i * 2] = sample;
      block[i * 2 + 1] = sample;
    }

    size_t written = 0;
    i2s_channel_write(tx, block, sizeof(block), &written, portMAX_DELAY);
    if (!active) playing = false;
  }
}

void submit(const Tune& tune) {
  if (!started) return;
  xQueueOverwrite(tuneQueue, &tune);
  if (tune.count > 0) playing = true;
}

}  // namespace

bool begin() {
  if (started) return true;

  i2s_chan_config_t chanCfg = I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_0, I2S_ROLE_MASTER);
  chanCfg.auto_clear = true;  // send silence when the task has nothing queued
  if (i2s_new_channel(&chanCfg, &tx, nullptr) != ESP_OK) {
    LOG_ERR("sound: i2s channel alloc failed");
    return false;
  }

  const i2s_std_clk_config_t clk = I2S_STD_CLK_DEFAULT_CONFIG(kSampleRate);
  const i2s_std_slot_config_t slot =
      I2S_STD_PHILIPS_SLOT_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_STEREO);
  i2s_std_config_t cfg = {};
  cfg.clk_cfg = clk;
  cfg.slot_cfg = slot;
  cfg.gpio_cfg.mclk = I2S_GPIO_UNUSED;
  cfg.gpio_cfg.bclk = (gpio_num_t)Board::kSpeakerBclk;
  cfg.gpio_cfg.ws = (gpio_num_t)Board::kSpeakerLrck;
  cfg.gpio_cfg.dout = (gpio_num_t)Board::kSpeakerDout;
  cfg.gpio_cfg.din = I2S_GPIO_UNUSED;
  if (i2s_channel_init_std_mode(tx, &cfg) != ESP_OK || i2s_channel_enable(tx) != ESP_OK) {
    LOG_ERR("sound: i2s init failed");
    return false;
  }

  tuneQueue = xQueueCreate(1, sizeof(Tune));
  if (!tuneQueue ||
      xTaskCreatePinnedToCore(synthTask, "sound", 4096, nullptr, 3, nullptr, 1) != pdPASS) {
    LOG_ERR("sound: task start failed");
    return false;
  }
  started = true;
  LOG_INFO("sound: ready");
  return true;
}

bool ready() { return started; }

void setVolume(uint8_t pct) { volumePct = pct > 100 ? 100 : pct; }
uint8_t volume() { return volumePct; }

void play(const Note* notes, size_t count) {
  Tune tune = {};
  if (notes) {
    if (count > kMaxNotes) count = kMaxNotes;
    for (size_t i = 0; i < count; ++i) tune.notes[i] = notes[i];
    tune.count = (uint8_t)count;
  }
  submit(tune);
}

void beep(uint16_t freqHz, uint16_t durationMs) {
  const Note note = {freqHz, durationMs};
  play(&note, 1);
}

void pip() { beep(kPipHz, kPipMs); }

void stop() {
  const Tune silence = {};
  submit(silence);
}

bool isPlaying() { return playing; }

}  // namespace Sound
