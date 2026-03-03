#include <FastLED.h>

// Порядок каналов WS2812B обычно GRB.
// Если цвета перепутаны, временно смените на RGB/BRG/RBG/GBR/BGR.
#define LED_COLOR_ORDER GRB

static const uint32_t SERIAL_BAUD_RATE = 115200;
static const uint8_t CHANNEL_COUNT = 5;
static const uint16_t LEDS_PER_CHANNEL = 10;

static const uint8_t PIN_CHANNEL_1 = D8;
static const uint8_t PIN_CHANNEL_2 = D7;
static const uint8_t PIN_CHANNEL_3 = D6;
static const uint8_t PIN_CHANNEL_4 = D5;
static const uint8_t PIN_CHANNEL_5 = D1;

CRGB strip1[LEDS_PER_CHANNEL];
CRGB strip2[LEDS_PER_CHANNEL];
CRGB strip3[LEDS_PER_CHANNEL];
CRGB strip4[LEDS_PER_CHANNEL];
CRGB strip5[LEDS_PER_CHANNEL];

CRGB* channelLeds[CHANNEL_COUNT] = {strip1, strip2, strip3, strip4, strip5};

void clearAll() {
  for (uint8_t channel = 0; channel < CHANNEL_COUNT; channel++) {
    for (uint16_t led = 0; led < LEDS_PER_CHANNEL; led++) {
      channelLeds[channel][led] = CRGB::Black;
    }
  }
}

void fillAll(const CRGB& color) {
  for (uint8_t channel = 0; channel < CHANNEL_COUNT; channel++) {
    for (uint16_t led = 0; led < LEDS_PER_CHANNEL; led++) {
      channelLeds[channel][led] = color;
    }
  }
}

void fillOnlyChannel(uint8_t channelIndex, const CRGB& color) {
  clearAll();
  if (channelIndex >= CHANNEL_COUNT) {
    return;
  }
  for (uint16_t led = 0; led < LEDS_PER_CHANNEL; led++) {
    channelLeds[channelIndex][led] = color;
  }
}

void setup() {
  Serial.begin(SERIAL_BAUD_RATE);

  FastLED.addLeds<WS2812B, PIN_CHANNEL_1, LED_COLOR_ORDER>(strip1, LEDS_PER_CHANNEL);
  FastLED.addLeds<WS2812B, PIN_CHANNEL_2, LED_COLOR_ORDER>(strip2, LEDS_PER_CHANNEL);
  FastLED.addLeds<WS2812B, PIN_CHANNEL_3, LED_COLOR_ORDER>(strip3, LEDS_PER_CHANNEL);
  FastLED.addLeds<WS2812B, PIN_CHANNEL_4, LED_COLOR_ORDER>(strip4, LEDS_PER_CHANNEL);
  FastLED.addLeds<WS2812B, PIN_CHANNEL_5, LED_COLOR_ORDER>(strip5, LEDS_PER_CHANNEL);

  FastLED.setBrightness(255);
  FastLED.setCorrection(UncorrectedColor);
  FastLED.setTemperature(UncorrectedTemperature);
  FastLED.setDither(0);

  clearAll();
  FastLED.show();
}

void loop() {
  // Этап 1: проверка каждого канала целиком (все 10 LED на одном канале).
  for (uint8_t channel = 0; channel < CHANNEL_COUNT; channel++) {
    fillOnlyChannel(channel, CRGB::White);
    FastLED.show();
    delay(900);
  }

  // Этап 2: проверка корректности цветовых каналов на всех лентах.
  fillAll(CRGB::Red);
  FastLED.show();
  delay(900);

  fillAll(CRGB::Green);
  FastLED.show();
  delay(900);

  fillAll(CRGB::Blue);
  FastLED.show();
  delay(900);

  // Этап 3: бегущая точка по каждому индексу LED.
  for (uint16_t ledIndex = 0; ledIndex < LEDS_PER_CHANNEL; ledIndex++) {
    clearAll();
    for (uint8_t channel = 0; channel < CHANNEL_COUNT; channel++) {
      channelLeds[channel][ledIndex] = CRGB::White;
    }
    FastLED.show();
    delay(220);
  }

  clearAll();
  FastLED.show();
  delay(700);
}
