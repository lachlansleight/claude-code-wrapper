# Host build of the sultana-bot-v4 firmware core (SultanaCore) and the
# sultana-replay CLI. Needs a C++17 compiler and make; no other tools.
#
#   make            build build/libSultanaCore.a and build/sultana-replay
#   make test       replay every fixture and diff its trace against the golden,
#                   then run the stepper simulation and the sound test
#   make golden     regenerate the golden traces (after an intended change)
#   make clean
#
# FIRMWARE_SRCS is the list of firmware files compiled for the host. The
# hardware drivers (display, stepper, LED ring, ...) are not in it: the
# host supplies its own versions from host/hal/. The Sultana app Xcode
# project (sultana-app/macos/) compiles the same list plus HOST_SRCS; keep
# them in sync.

HOST_DIR := $(patsubst %/,%,$(dir $(abspath $(lastword $(MAKEFILE_LIST)))))
FW_DIR   := $(abspath $(HOST_DIR)/../src)
BUILD    := $(HOST_DIR)/build

CXX      ?= c++
ifeq ($(origin CXX),default)
CXX      := c++
endif
AR       ?= ar

FIRMWARE_SRCS := \
  agents/AgentEvents.cpp \
  agents/BridgeControl.cpp \
  app/EventRouter.cpp \
  app/SceneContextFill.cpp \
  app/VerbSound.cpp \
  audio/Synth.cpp \
  behaviour/EmotionBlend.cpp \
  behaviour/EmotionSystem.cpp \
  behaviour/VerbSystem.cpp \
  core/AsciiCopy.cpp \
  face/ActivityDots.cpp \
  face/EffectsRenderer.cpp \
  face/FacePreset.cpp \
  face/FaceRenderer.cpp \
  face/PresetBlob.cpp \
  face/FrameController.cpp \
  face/FrameEffective.cpp \
  face/LedSpotlight.cpp \
  face/MoodRingRenderer.cpp \
  face/Scene.cpp \
  face/SceneTypes.cpp \
  face/TextScene.cpp \
  face/VerbTimeline.cpp \
  hal/Motion.cpp \
  hal/MotionBehaviors.cpp \
  hal/Settings.cpp

HOST_SRCS := \
  hal/Display_host.cpp \
  hal/Bridge_host.cpp \
  hal/LedRing_host.cpp \
  hal/Sound_host.cpp \
  hal/Stepper_host.cpp \
  core/sultana_core.cpp

CLI_SRCS := \
  cli/sultana_replay.cpp \
  cli/png.cpp

INCLUDES := \
  -I$(HOST_DIR)/stubs \
  -I$(HOST_DIR)/hal \
  -I$(HOST_DIR)/core \
  -I$(HOST_DIR)/third_party/ArduinoJson \
  -I$(FW_DIR)

CXXFLAGS_COMMON := -std=gnu++17 -O2 -g -D_USE_MATH_DEFINES -MMD -MP $(INCLUDES)
# Firmware sources are compiled exactly as they are; their warnings are the
# firmware's business, so silence them here. Host code is held to -Wall.
CXXFLAGS_FW   := $(CXXFLAGS_COMMON) -w
CXXFLAGS_HOST := $(CXXFLAGS_COMMON) -Wall -Wextra -Wno-unused-parameter

# On Windows, link gcc's runtime into the tools so they run from any shell.
# Left as DLLs, they load whichever libstdc++ and libwinpthread come first on
# PATH, and other programs put older copies there.
ifeq ($(OS),Windows_NT)
LDFLAGS_HOST := -static
endif

FW_OBJS   := $(addprefix $(BUILD)/fw/,$(FIRMWARE_SRCS:.cpp=.o))
HOST_OBJS := $(addprefix $(BUILD)/host/,$(HOST_SRCS:.cpp=.o))
CLI_OBJS  := $(addprefix $(BUILD)/host/,$(CLI_SRCS:.cpp=.o))

LIB := $(BUILD)/libSultanaCore.a
CLI := $(BUILD)/sultana-replay
# The real hal/Stepper.cpp, built against stepper-sim/'s stand-in hardware.
STEPPER_SIM := $(BUILD)/stepper-sim
# The synth and the verb sound player, checked against the host build.
SOUND_TEST := $(BUILD)/sound-test
# The preset test feeds the loader damaged blobs, so it and all the firmware
# it links are built again with the sanitizers on. Set SANITIZE= (empty) for
# a compiler that has none.
PRESET_TEST := $(BUILD)/preset-test
ifeq ($(OS),Windows_NT)
SANITIZE ?=
else
SANITIZE ?= -fsanitize=address,undefined -fno-sanitize-recover=undefined
endif
SAN_OBJS := $(addprefix $(BUILD)/san/fw/,$(FIRMWARE_SRCS:.cpp=.o)) \
            $(addprefix $(BUILD)/san/host/,$(HOST_SRCS:.cpp=.o))
# Robot-only code the preset test also covers: which stored preset a robot
# starts on (app/StoredPreset.cpp), over an in-memory store. It is not part
# of SultanaCore; the desktop apps keep their presets themselves.
STORED_OBJS := $(BUILD)/san/fw/app/StoredPreset.o $(BUILD)/san/host/hal/PresetStore_host.o
# The built-in preset as a blob: what the bridge's compiler must also produce.
BUILTIN_BLOB := $(HOST_DIR)/fixtures/builtin.blob

FIXTURES := $(wildcard $(HOST_DIR)/fixtures/*.jsonl)
GOLDENS  := $(FIXTURES:.jsonl=.trace.txt)

.PHONY: all test golden clean

all: $(LIB) $(CLI) $(STEPPER_SIM) $(SOUND_TEST) $(PRESET_TEST)

$(BUILD)/fw/%.o: $(FW_DIR)/%.cpp
	@mkdir -p $(dir $@)
	$(CXX) $(CXXFLAGS_FW) -c $< -o $@

$(BUILD)/host/%.o: $(HOST_DIR)/%.cpp
	@mkdir -p $(dir $@)
	$(CXX) $(CXXFLAGS_HOST) -I$(HOST_DIR)/cli -c $< -o $@

$(BUILD)/san/fw/%.o: $(FW_DIR)/%.cpp
	@mkdir -p $(dir $@)
	$(CXX) $(CXXFLAGS_FW) $(SANITIZE) -c $< -o $@

$(BUILD)/san/host/%.o: $(HOST_DIR)/%.cpp
	@mkdir -p $(dir $@)
	$(CXX) $(CXXFLAGS_HOST) $(SANITIZE) -I$(HOST_DIR)/cli -c $< -o $@

$(LIB): $(FW_OBJS) $(HOST_OBJS)
	@rm -f $@
	$(AR) rcs $@ $^

$(CLI): $(CLI_OBJS) $(LIB)
	$(CXX) -o $@ $(CLI_OBJS) $(LIB) $(LDFLAGS_HOST)

$(STEPPER_SIM): $(HOST_DIR)/stepper-sim/stepper_sim.cpp $(FW_DIR)/hal/Stepper.cpp \
                $(FW_DIR)/hal/Stepper.h $(FW_DIR)/hal/Board.h $(wildcard $(HOST_DIR)/stepper-sim/*.h) \
                $(wildcard $(HOST_DIR)/stepper-sim/driver/*.h)
	@mkdir -p $(dir $@)
	$(CXX) -std=gnu++17 -O1 -g -w -I$(HOST_DIR)/stepper-sim -I$(FW_DIR) \
	  $(HOST_DIR)/stepper-sim/stepper_sim.cpp $(FW_DIR)/hal/Stepper.cpp -o $@ $(LDFLAGS_HOST)

$(SOUND_TEST): $(HOST_DIR)/sound-test/sound_test.cpp $(LIB)
	@mkdir -p $(dir $@)
	$(CXX) $(CXXFLAGS_HOST) $(HOST_DIR)/sound-test/sound_test.cpp $(LIB) -o $@

$(PRESET_TEST): $(HOST_DIR)/preset-test/preset_test.cpp $(HOST_DIR)/core/blob_writer.h \
                $(HOST_DIR)/hal/PresetStore_host.h $(SAN_OBJS) $(STORED_OBJS)
	@mkdir -p $(dir $@)
	$(CXX) $(CXXFLAGS_HOST) $(SANITIZE) $(HOST_DIR)/preset-test/preset_test.cpp $(SAN_OBJS) $(STORED_OBJS) -o $@ $(LDFLAGS_HOST)

# Golden traces: the robot's behaviour for each fixture, seed 1.
test: $(CLI) $(STEPPER_SIM) $(SOUND_TEST) $(PRESET_TEST)
	@status=0; \
	for f in $(FIXTURES); do \
	  g=$${f%.jsonl}.trace.txt; name=$$(basename $$f .jsonl); \
	  if [ ! -f $$g ]; then echo "MISSING $$name (run make golden)"; status=1; continue; fi; \
	  if $(CLI) $$f --trace --seed 1 | diff -u $$g - > $(BUILD)/$$name.diff; then \
	    echo "ok      $$name"; rm -f $(BUILD)/$$name.diff; \
	  else echo "CHANGED $$name (see build/$$name.diff)"; status=1; fi; \
	done; \
	if $(CLI) --dump-builtin $(BUILD)/builtin.blob && cmp -s $(BUILD)/builtin.blob $(BUILTIN_BLOB); then \
	  echo "ok      builtin.blob"; \
	else echo "CHANGED builtin.blob: the built-in preset is not the committed blob (run make golden)"; status=1; fi; \
	for f in $(FIXTURES); do \
	  g=$${f%.jsonl}.trace.txt; name=$$(basename $$f .jsonl); \
	  if $(CLI) $$f --preset $(BUILTIN_BLOB) --trace --seed 1 | diff -u $$g - > $(BUILD)/$$name.blob.diff \
	     && [ "$$($(CLI) $$f --seed 1 --frame-hash)" = "$$($(CLI) $$f --preset $(BUILTIN_BLOB) --seed 1 --frame-hash)" ]; then \
	    echo "ok      $$name, from the blob"; rm -f $(BUILD)/$$name.blob.diff; \
	  else echo "CHANGED $$name when the built-in is loaded from its blob (see build/$$name.blob.diff)"; status=1; fi; \
	done; \
	$(STEPPER_SIM) || status=1; \
	$(SOUND_TEST) || status=1; \
	$(PRESET_TEST) || status=1; \
	exit $$status

golden: $(CLI)
	@$(CLI) --dump-builtin $(BUILTIN_BLOB) && echo "wrote builtin.blob"
	@for f in $(FIXTURES); do \
	  $(CLI) $$f --trace --seed 1 > $${f%.jsonl}.trace.txt && echo "wrote $$(basename $${f%.jsonl}).trace.txt"; \
	done

clean:
	rm -rf $(BUILD)

-include $(FW_OBJS:.o=.d) $(HOST_OBJS:.o=.d) $(CLI_OBJS:.o=.d) $(SAN_OBJS:.o=.d) $(STORED_OBJS:.o=.d)
