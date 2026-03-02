#include <ArduinoJson.h>
#include <FastLED.h>

// Порядок цветовых каналов ленты. Для большинства WS2812B это GRB.
// Если цвета неверные, попробуйте RGB/BRG/RBG/GBR/BGR.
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

CRGB* channelLeds[CHANNEL_COUNT] = { strip1, strip2, strip3, strip4, strip5 };
uint16_t channelLedCounts[CHANNEL_COUNT] = {
  LEDS_PER_CHANNEL,
  LEDS_PER_CHANNEL,
  LEDS_PER_CHANNEL,
  LEDS_PER_CHANNEL,
  LEDS_PER_CHANNEL
};

String serialLineBuffer;
bool streamPlayMode = false;
uint16_t streamFrameMs = 200;
uint32_t lastFrameAppliedAt = 0;

uint8_t hexNibble(char c) {
  if (c >= '0' && c <= '9') {
    return static_cast<uint8_t>(c - '0');
  }
  if (c >= 'A' && c <= 'F') {
    return static_cast<uint8_t>(10 + (c - 'A'));
  }
  if (c >= 'a' && c <= 'f') {
    return static_cast<uint8_t>(10 + (c - 'a'));
  }
  return 0;
}

CRGB parseHexColor(const String& hexColor) {
  String normalized = hexColor;
  normalized.trim();
  if (normalized.startsWith("#")) {
    normalized = normalized.substring(1);
  }
  if (normalized.length() < 6) {
    return CRGB::Black;
  }

  const uint8_t r = static_cast<uint8_t>(
    (hexNibble(normalized.charAt(0)) << 4) | hexNibble(normalized.charAt(1)));
  const uint8_t g = static_cast<uint8_t>(
    (hexNibble(normalized.charAt(2)) << 4) | hexNibble(normalized.charAt(3)));
  const uint8_t b = static_cast<uint8_t>(
    (hexNibble(normalized.charAt(4)) << 4) | hexNibble(normalized.charAt(5)));
  return CRGB(r, g, b);
}

int channelIndexByName(const String& channelName) {
  if (!channelName.startsWith("channel")) {
    return -1;
  }
  const int channelNumber = channelName.substring(7).toInt();
  if (channelNumber < 1 || channelNumber > CHANNEL_COUNT) {
    return -1;
  }
  return channelNumber - 1;
}

void setAllLedsColor(const CRGB& color) {
  for (uint8_t channelIndex = 0; channelIndex < CHANNEL_COUNT; channelIndex++) {
    for (uint16_t ledIndex = 0; ledIndex < LEDS_PER_CHANNEL; ledIndex++) {
      channelLeds[channelIndex][ledIndex] = color;
    }
  }
}

String extractColorToken(JsonVariant colorValue) {
  if (colorValue.is<const char*>()) {
    const char* token = colorValue.as<const char*>();
    return token ? String(token) : String("");
  }

  if (colorValue.is<long>() || colorValue.is<unsigned long>()) {
    unsigned long numericColor = colorValue.as<unsigned long>();
    if (numericColor > 0xFFFFFFUL) {
      numericColor = numericColor & 0xFFFFFFUL;
    }
    char hexBuffer[7];
    snprintf(hexBuffer, sizeof(hexBuffer), "%06lX", numericColor);
    return String(hexBuffer);
  }

  JsonObject colorObject = colorValue.as<JsonObject>();
  if (!colorObject.isNull()) {
    if (colorObject["color"].is<const char*>()) {
      return String(colorObject["color"].as<const char*>());
    }
    if (colorObject["hex"].is<const char*>()) {
      return String(colorObject["hex"].as<const char*>());
    }
    if (colorObject["value"].is<const char*>()) {
      return String(colorObject["value"].as<const char*>());
    }

    int red = 0;
    int green = 0;
    int blue = 0;
    if (colorObject["r"].is<int>()) {
      red = colorObject["r"].as<int>();
    } else if (colorObject["red"].is<int>()) {
      red = colorObject["red"].as<int>();
    }
    if (colorObject["g"].is<int>()) {
      green = colorObject["g"].as<int>();
    } else if (colorObject["green"].is<int>()) {
      green = colorObject["green"].as<int>();
    }
    if (colorObject["b"].is<int>()) {
      blue = colorObject["b"].as<int>();
    } else if (colorObject["blue"].is<int>()) {
      blue = colorObject["blue"].as<int>();
    }
    red = constrain(red, 0, 255);
    green = constrain(green, 0, 255);
    blue = constrain(blue, 0, 255);
    if (red > 0 || green > 0 || blue > 0) {
      char rgbHex[7];
      snprintf(rgbHex, sizeof(rgbHex), "%02X%02X%02X", red, green, blue);
      return String(rgbHex);
    }
  }

  return String("");
}

JsonArray resolveChannelColors(JsonVariant channelValue) {
  JsonArray directArray = channelValue.as<JsonArray>();
  if (!directArray.isNull()) {
    return directArray;
  }

  JsonObject channelObject = channelValue.as<JsonObject>();
  if (channelObject.isNull()) {
    return JsonArray();
  }

  JsonArray colorsArray = channelObject["colors"].as<JsonArray>();
  if (!colorsArray.isNull()) {
    return colorsArray;
  }

  JsonArray ledsArray = channelObject["leds"].as<JsonArray>();
  if (!ledsArray.isNull()) {
    return ledsArray;
  }

  return JsonArray();
}

JsonObject resolveFrameChannels(JsonDocument& doc) {
  JsonObject channels = doc["channels"].as<JsonObject>();
  if (!channels.isNull()) {
    return channels;
  }

  JsonObject frameObject = doc["frame"].as<JsonObject>();
  if (!frameObject.isNull()) {
    return frameObject;
  }

  return JsonObject();
}

void applyFrameChannels(JsonObject channelsObject, bool clearBeforeApply = true) {
  if (clearBeforeApply) {
    setAllLedsColor(CRGB::Black);
  }

  for (JsonPair channelPair : channelsObject) {
    const String channelName = String(channelPair.key().c_str());
    const int channelIndex = channelIndexByName(channelName);
    if (channelIndex < 0) {
      continue;
    }
    JsonArray ledColors = resolveChannelColors(channelPair.value());
    if (ledColors.isNull()) {
      continue;
    }

    uint16_t ledCount = channelLedCounts[channelIndex];
    if (ledCount <= 0 || ledCount > LEDS_PER_CHANNEL) {
      ledCount = LEDS_PER_CHANNEL;
    }
    if (ledColors.size() > ledCount) {
      ledCount = static_cast<uint16_t>(
        ledColors.size() > LEDS_PER_CHANNEL ? LEDS_PER_CHANNEL
                                            : ledColors.size());
    }

    for (uint16_t ledIndex = 0; ledIndex < LEDS_PER_CHANNEL; ledIndex++) {
      if (ledIndex >= ledCount || ledIndex >= ledColors.size()) {
        channelLeds[channelIndex][ledIndex] = CRGB::Black;
      } else {
        const String colorHex = extractColorToken(ledColors[ledIndex]);
        channelLeds[channelIndex][ledIndex] = parseHexColor(colorHex);
      }
    }
  }
}

void sendAck(const char* ackType, int indexValue = -1) {
  StaticJsonDocument<192> ackDoc;
  ackDoc["ack"] = true;
  ackDoc["type"] = ackType;
  if (indexValue >= 0) {
    ackDoc["index"] = indexValue;
  }
  serializeJson(ackDoc, Serial);
  Serial.println();
}

void sendError(const String& errorText) {
  StaticJsonDocument<256> errDoc;
  errDoc["ack"] = false;
  errDoc["error"] = errorText;
  serializeJson(errDoc, Serial);
  Serial.println();
}

void applyFrameDelayIfNeeded() {
  if (!streamPlayMode || streamFrameMs == 0) {
    return;
  }
  const uint32_t now = millis();
  const uint32_t nextAt = lastFrameAppliedAt + streamFrameMs;
  if (nextAt > now) {
    delay(nextAt - now);
  }
}

void applyChannelLedCounts(JsonObject counts) {
  if (counts.isNull()) {
    return;
  }

  for (JsonPair countPair : counts) {
    const String channelName = String(countPair.key().c_str());
    const int channelIndex = channelIndexByName(channelName);
    if (channelIndex < 0) {
      continue;
    }
    const uint16_t nextLedCount =
      static_cast<uint16_t>(countPair.value().as<int>());
    if (nextLedCount > 0 && nextLedCount <= LEDS_PER_CHANNEL) {
      channelLedCounts[channelIndex] = nextLedCount;
    }
  }
}

void handleStart(JsonDocument& doc) {
  const String mode = String(doc["mode"] | "upload");
  streamPlayMode = mode == "play";
  streamFrameMs = static_cast<uint16_t>(doc["frameMs"] | 200);
  if (streamFrameMs == 0) {
    streamFrameMs = 200;
  }
  lastFrameAppliedAt = millis();

  applyChannelLedCounts(doc["channelLedCounts"]);

  setAllLedsColor(CRGB::Black);
  FastLED.show();
  sendAck("start");
}

void handleFrame(JsonDocument& doc) {
  applyFrameDelayIfNeeded();
  JsonObject channels = resolveFrameChannels(doc);
  if (channels.isNull()) {
    sendError("frame.channels/frame отсутствует");
    return;
  }
  applyFrameChannels(channels);
  FastLED.show();
  lastFrameAppliedAt = millis();

  const int frameIndex = doc["index"] | -1;
  sendAck("frame", frameIndex);
}

void handleEnd() {
  streamPlayMode = false;
  streamFrameMs = 200;
  sendAck("end");
}

void handleTestLed(JsonDocument& doc) {
  applyChannelLedCounts(doc["channelLedCounts"]);
  JsonObject frameChannels = resolveFrameChannels(doc);
  if (!frameChannels.isNull()) {
    applyFrameChannels(frameChannels);
  } else {
    const String colorHex = extractColorToken(doc["color"]);
    const CRGB color = parseHexColor(colorHex.length() > 0 ? colorHex : "FF5500");
    setAllLedsColor(color);
  }
  FastLED.show();
  sendAck("test-led");
}

void handleIncomingLine(const String& line) {
  if (line.length() == 0) {
    return;
  }

  DynamicJsonDocument doc(12288);
  DeserializationError parseError = deserializeJson(doc, line);
  if (parseError) {
    sendError(String("json parse error: ") + parseError.c_str());
    return;
  }

  const String msgType = String(doc["type"] | "");
  if (msgType == "start") {
    handleStart(doc);
    return;
  }
  if (msgType == "frame") {
    handleFrame(doc);
    return;
  }
  if (msgType == "end") {
    handleEnd();
    return;
  }
  if (msgType == "test-led") {
    handleTestLed(doc);
    return;
  }
  if (msgType == "ping") {
    sendAck("pong");
    return;
  }

  sendError(String("unsupported type: ") + msgType);
}

void readSerialLines() {
  while (Serial.available() > 0) {
    char nextChar = static_cast<char>(Serial.read());
    if (nextChar == '\r') {
      continue;
    }
    if (nextChar == '\n') {
      String line = serialLineBuffer;
      serialLineBuffer = "";
      line.trim();
      if (line.length() > 0) {
        handleIncomingLine(line);
      }
      continue;
    }
    serialLineBuffer += nextChar;
    if (serialLineBuffer.length() > 14000) {
      serialLineBuffer = "";
      sendError("line too long");
    }
  }
}

void setup() {
  Serial.begin(SERIAL_BAUD_RATE);
  FastLED.setBrightness(255);
  // Отключаем dithering, чтобы убрать мерцание и дрожание оттенков.
  FastLED.setDither(0);
  FastLED.clear(true);

  FastLED.addLeds<WS2812B, PIN_CHANNEL_1, LED_COLOR_ORDER>(
    strip1,
    LEDS_PER_CHANNEL
  );
  FastLED.addLeds<WS2812B, PIN_CHANNEL_2, LED_COLOR_ORDER>(
    strip2,
    LEDS_PER_CHANNEL
  );
  FastLED.addLeds<WS2812B, PIN_CHANNEL_3, LED_COLOR_ORDER>(
    strip3,
    LEDS_PER_CHANNEL
  );
  FastLED.addLeds<WS2812B, PIN_CHANNEL_4, LED_COLOR_ORDER>(
    strip4,
    LEDS_PER_CHANNEL
  );
  FastLED.addLeds<WS2812B, PIN_CHANNEL_5, LED_COLOR_ORDER>(
    strip5,
    LEDS_PER_CHANNEL
  );

  setAllLedsColor(CRGB::Black);
  FastLED.show();

  sendAck("ready");
}

void loop() {
  readSerialLines();
}
