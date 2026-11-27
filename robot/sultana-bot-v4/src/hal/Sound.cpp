#include "Sound.h"

#include <driver/i2s_std.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include <freertos/task.h>

#include "../core/DebugLog.h"
#include "Board.h"

namespace Sound {

namespace {

// Format taken from Waveshare's example for this DAC: it has no MCLK pin
// and derives its clock from BCLK, which this format is known to satisfy.
constexpr uint32_t kSampleRate = 44100;
// Samples made per pass of the task, and the size of one of the driver's
// buffers. With four buffers a note is heard about 15 ms after it is asked
// for: under one frame of the face.
constexpr size_t kBlockFrames = 160;
constexpr uint32_t kDmaBuffers = 4;

// Peak output at 100% volume, as a fraction of full scale.
constexpr float kFullScale = 0.9f;

constexpr uint16_t kPipHz = 1760;
constexpr uint16_t kPipMs = 35;
constexpr float kBeepLevel = 0.8f;
constexpr float kBeepFadeMs = 4.0f;

struct Command {
  enum Kind : uint8_t { NoteOn, NoteOff, AllOff } kind;
  uint16_t tag;
  uint32_t holdMs;
  Synth::NoteParams params;
};
constexpr UBaseType_t kQueueLength = 24;

i2s_chan_handle_t tx = nullptr;
QueueHandle_t commands = nullptr;
bool started = false;
volatile bool playing = false;
volatile uint8_t volumePct = 50;
volatile bool mutedFlag = false;

Synth::Engine engine;

void apply(const Command& c) {
  switch (c.kind) {
    case Command::NoteOn: engine.noteOn(c.params, c.tag, c.holdMs); break;
    case Command::NoteOff: engine.noteOff(c.tag); break;
    case Command::AllOff: engine.allNotesOff(); break;
  }
}

void synthTask(void*) {
  static int16_t mono[kBlockFrames];
  static int16_t block[kBlockFrames * 2];  // stereo, interleaved

  for (;;) {
    // Silent: sleep until asked for something (the driver sends silence by
    // itself). Sounding: take whatever has arrived and keep going.
    Command c;
    const bool got = xQueueReceive(commands, &c, engine.idle() ? portMAX_DELAY : 0) == pdTRUE;
    // Before the note starts, so a change made in silence applies in full.
    engine.setGain(mutedFlag ? 0.0f : kFullScale * (float)volumePct / 100.0f);
    if (got) {
      apply(c);
      while (xQueueReceive(commands, &c, 0) == pdTRUE) apply(c);
    }

    engine.render(mono, kBlockFrames);
    for (size_t i = 0; i < kBlockFrames; ++i) {
      block[i * 2] = mono[i];
      block[i * 2 + 1] = mono[i];
    }

    size_t written = 0;
    i2s_channel_write(tx, block, sizeof(block), &written, portMAX_DELAY);
    playing = !engine.idle();
  }
}

void submit(const Command& c) {
  if (!started) return;
  // Never wait: the caller is the main loop. A full queue drops the request.
  if (xQueueSend(commands, &c, 0) == pdTRUE && c.kind == Command::NoteOn) playing = true;
}

}  // namespace

bool begin() {
  if (started) return true;

  i2s_chan_config_t chanCfg = I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_0, I2S_ROLE_MASTER);
  chanCfg.auto_clear = true;  // send silence when the task has nothing queued
  chanCfg.dma_desc_num = kDmaBuffers;
  chanCfg.dma_frame_num = kBlockFrames;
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

  engine.begin((float)kSampleRate);
  commands = xQueueCreate(kQueueLength, sizeof(Command));
  if (!commands ||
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

void setMuted(bool muted) { mutedFlag = muted; }
bool muted() { return mutedFlag; }

void noteOn(const Synth::NoteParams& params, uint16_t tag, uint32_t holdMs) {
  Command c = {};
  c.kind = Command::NoteOn;
  c.tag = tag;
  c.holdMs = holdMs;
  c.params = params;
  submit(c);
}

void noteOff(uint16_t tag) {
  Command c = {};
  c.kind = Command::NoteOff;
  c.tag = tag;
  submit(c);
}

void allNotesOff() {
  Command c = {};
  c.kind = Command::AllOff;
  submit(c);
}

void beep(uint16_t freqHz, uint16_t durationMs) {
  const Synth::NoteParams tone = {
      Synth::Wave::Sine, (float)freqHz, kBeepLevel, kBeepFadeMs, 0.0f, 1.0f, kBeepFadeMs,
  };
  noteOff(kBeepTag);
  noteOn(tone, kBeepTag, durationMs);
}

void pip() { beep(kPipHz, kPipMs); }

bool isPlaying() { return playing; }

}  // namespace Sound
