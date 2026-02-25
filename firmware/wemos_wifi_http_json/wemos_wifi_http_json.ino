#include <ArduinoJson.h>
#include <ESP8266WebServer.h>
#include <ESP8266WiFi.h>
#include <FastLED.h>

static const char* WIFI_SSID = "YOUR_WIFI_SSID";
static const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";
static const char* DEVICE_ID = "wemos-led-01";
static const uint16_t HTTP_PORT = 80;

static const uint32_t SERIAL_BAUD_RATE = 115200;
static const uint8_t CHANNEL_COUNT = 5;
static const uint16_t LEDS_PER_CHANNEL = 10;

static const uint8_t PIN_CHANNEL_1 = D8;
static const uint8_t PIN_CHANNEL_2 = D7;
static const uint8_t PIN_CHANNEL_3 = D6;
static const uint8_t PIN_CHANNEL_4 = D5;
static const uint8_t PIN_CHANNEL_5 = D1;

static const uint16_t DEFAULT_FRAME_MS = 200;
static const uint8_t DEFAULT_BRIGHTNESS_PERCENT = 60;
static const uint32_t WIFI_RECONNECT_INTERVAL_MS = 5000;

CRGB strip1[LEDS_PER_CHANNEL];
CRGB strip2[LEDS_PER_CHANNEL];
CRGB strip3[LEDS_PER_CHANNEL];
CRGB strip4[LEDS_PER_CHANNEL];
CRGB strip5[LEDS_PER_CHANNEL];

CRGB* channelLeds[CHANNEL_COUNT] = {strip1, strip2, strip3, strip4, strip5};
uint16_t channelLedCounts[CHANNEL_COUNT] = {
  LEDS_PER_CHANNEL,
  LEDS_PER_CHANNEL,
  LEDS_PER_CHANNEL,
  LEDS_PER_CHANNEL,
  LEDS_PER_CHANNEL};

ESP8266WebServer server(HTTP_PORT);

bool streamPlayMode = false;
uint16_t streamFrameMs = DEFAULT_FRAME_MS;
uint32_t lastFrameAppliedAt = 0;
uint8_t currentBrightnessPercent = DEFAULT_BRIGHTNESS_PERCENT;
uint32_t lastWifiReconnectAt = 0;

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

uint8_t normalizeBrightnessPercent(int rawPercent) {
  if (rawPercent < 1) {
    return 1;
  }
  if (rawPercent > 100) {
    return 100;
  }
  return static_cast<uint8_t>(rawPercent);
}

void applyBrightnessPercent(uint8_t brightnessPercent) {
  currentBrightnessPercent = normalizeBrightnessPercent(brightnessPercent);
  const uint16_t scaled =
    static_cast<uint16_t>(currentBrightnessPercent) * static_cast<uint16_t>(255);
  const uint8_t fastLedBrightness = static_cast<uint8_t>((scaled + 50) / 100);
  FastLED.setBrightness(fastLedBrightness);
}

void applyBrightnessFromJson(JsonDocument& doc) {
  const int payloadBrightness =
    doc["brightnessPercent"] | static_cast<int>(currentBrightnessPercent);
  applyBrightnessPercent(normalizeBrightnessPercent(payloadBrightness));
}

void setAllLedsColor(const CRGB& color) {
  for (uint8_t channelIndex = 0; channelIndex < CHANNEL_COUNT; channelIndex++) {
    for (uint16_t ledIndex = 0; ledIndex < channelLedCounts[channelIndex];
         ledIndex++) {
      channelLeds[channelIndex][ledIndex] = color;
    }
  }
}

void applyChannelLedCounts(JsonObject countsObject) {
  if (countsObject.isNull()) {
    return;
  }

  for (JsonPair countPair : countsObject) {
    const String channelName = String(countPair.key().c_str());
    const int channelIndex = channelIndexByName(channelName);
    if (channelIndex < 0) {
      continue;
    }
    const int nextLedCount = countPair.value().as<int>();
    if (nextLedCount <= 0 || nextLedCount > LEDS_PER_CHANNEL) {
      continue;
    }
    channelLedCounts[channelIndex] = static_cast<uint16_t>(nextLedCount);
  }
}

void applyFrameChannels(JsonObject channelsObject) {
  for (JsonPair channelPair : channelsObject) {
    const String channelName = String(channelPair.key().c_str());
    const int channelIndex = channelIndexByName(channelName);
    if (channelIndex < 0) {
      continue;
    }

    JsonArray ledColors = channelPair.value().as<JsonArray>();
    if (ledColors.isNull()) {
      continue;
    }

    const uint16_t ledCount = channelLedCounts[channelIndex];
    for (uint16_t ledIndex = 0; ledIndex < ledCount; ledIndex++) {
      if (ledIndex >= ledColors.size()) {
        channelLeds[channelIndex][ledIndex] = CRGB::Black;
        continue;
      }
      const String colorHex = String(ledColors[ledIndex].as<const char*>());
      channelLeds[channelIndex][ledIndex] = parseHexColor(colorHex);
    }
  }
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

void sendJsonResponse(bool ok,
                      const String& type,
                      const String& message,
                      int statusCode,
                      int frameIndex = -1) {
  StaticJsonDocument<384> responseDoc;
  responseDoc["ok"] = ok;
  responseDoc["deviceId"] = DEVICE_ID;
  responseDoc["type"] = type;
  responseDoc["message"] = message;
  responseDoc["ip"] = WiFi.localIP().toString();
  responseDoc["brightnessPercent"] = currentBrightnessPercent;
  if (frameIndex >= 0) {
    responseDoc["index"] = frameIndex;
  }

  String responseBody;
  serializeJson(responseDoc, responseBody);
  server.send(statusCode, "application/json; charset=utf-8", responseBody);
}

void handleStart(JsonDocument& doc) {
  const String mode = String(doc["mode"] | "upload");
  streamPlayMode = mode == "play";
  streamFrameMs =
    static_cast<uint16_t>(doc["frameMs"] | static_cast<int>(DEFAULT_FRAME_MS));
  if (streamFrameMs == 0) {
    streamFrameMs = DEFAULT_FRAME_MS;
  }

  applyBrightnessFromJson(doc);
  JsonObject channelCounts = doc["channelLedCounts"];
  applyChannelLedCounts(channelCounts);

  setAllLedsColor(CRGB::Black);
  FastLED.show();
  lastFrameAppliedAt = millis();

  sendJsonResponse(true, "start", "Готово", 200);
}

void handleFrame(JsonDocument& doc) {
  JsonObject channels = doc["channels"];
  if (channels.isNull()) {
    sendJsonResponse(false, "frame", "Отсутствует поле channels", 400);
    return;
  }

  applyFrameDelayIfNeeded();
  applyFrameChannels(channels);
  FastLED.show();
  lastFrameAppliedAt = millis();

  const int frameIndex = doc["index"] | -1;
  sendJsonResponse(true, "frame", "Кадр применен", 200, frameIndex);
}

void handleEnd() {
  streamPlayMode = false;
  streamFrameMs = DEFAULT_FRAME_MS;
  sendJsonResponse(true, "end", "Поток завершен", 200);
}

void handleTestLed(JsonDocument& doc) {
  applyBrightnessFromJson(doc);
  const String colorHex = String(doc["color"] | "FF5500");
  const CRGB color = parseHexColor(colorHex);
  setAllLedsColor(color);
  FastLED.show();
  sendJsonResponse(true, "test-led", "Цвет применен", 200);
}

void handleFullScenario(JsonDocument& doc) {
  const String mode = String(doc["mode"] | "upload");
  streamPlayMode = mode == "play";
  streamFrameMs =
    static_cast<uint16_t>(doc["frameMs"] | static_cast<int>(DEFAULT_FRAME_MS));
  if (streamFrameMs == 0) {
    streamFrameMs = DEFAULT_FRAME_MS;
  }

  applyBrightnessFromJson(doc);
  JsonObject channelCounts = doc["channelLedCounts"];
  applyChannelLedCounts(channelCounts);

  JsonArray framesArray = doc["frames"].as<JsonArray>();
  if (framesArray.isNull() || framesArray.size() == 0) {
    sendJsonResponse(false, "scenario", "В payload нет frames", 400);
    return;
  }

  setAllLedsColor(CRGB::Black);
  FastLED.show();
  lastFrameAppliedAt = millis();

  for (uint16_t frameIndex = 0; frameIndex < framesArray.size(); frameIndex++) {
    JsonObject frameObject = framesArray[frameIndex].as<JsonObject>();
    if (frameObject.isNull()) {
      continue;
    }
    applyFrameDelayIfNeeded();
    applyFrameChannels(frameObject);
    FastLED.show();
    lastFrameAppliedAt = millis();
  }

  streamPlayMode = false;
  streamFrameMs = DEFAULT_FRAME_MS;
  sendJsonResponse(true, "scenario", "Сценарий применен", 200);
}

void handleScenarioPost() {
  if (!server.hasArg("plain")) {
    sendJsonResponse(false, "scenario", "Пустой HTTP body", 400);
    return;
  }

  const String body = server.arg("plain");
  if (body.length() == 0) {
    sendJsonResponse(false, "scenario", "Пустой payload", 400);
    return;
  }

  DynamicJsonDocument doc(16384);
  DeserializationError parseError = deserializeJson(doc, body);
  if (parseError) {
    const String parseErrorText = String("json parse error: ") + parseError.c_str();
    sendJsonResponse(false, "scenario", parseErrorText, 400);
    return;
  }

  if (doc.containsKey("type")) {
    const String type = String(doc["type"] | "");
    if (type == "start") {
      handleStart(doc);
      return;
    }
    if (type == "frame") {
      handleFrame(doc);
      return;
    }
    if (type == "end") {
      handleEnd();
      return;
    }
    if (type == "test-led") {
      handleTestLed(doc);
      return;
    }

    sendJsonResponse(false,
                     "scenario",
                     String("Неподдерживаемый type: ") + type,
                     400);
    return;
  }

  if (doc.containsKey("frames")) {
    handleFullScenario(doc);
    return;
  }

  sendJsonResponse(false,
                   "scenario",
                   "Неподдерживаемый payload. Ожидается type или frames.",
                   400);
}

void handleStatusGet() {
  StaticJsonDocument<512> statusDoc;
  statusDoc["ok"] = true;
  statusDoc["deviceId"] = DEVICE_ID;
  statusDoc["connected"] = WiFi.status() == WL_CONNECTED;
  statusDoc["ip"] = WiFi.localIP().toString();
  statusDoc["ssid"] = WiFi.SSID();
  statusDoc["rssi"] = WiFi.RSSI();
  statusDoc["uptimeMs"] = millis();
  statusDoc["freeHeap"] = ESP.getFreeHeap();
  statusDoc["frameMs"] = streamFrameMs;
  statusDoc["playMode"] = streamPlayMode;
  statusDoc["brightnessPercent"] = currentBrightnessPercent;

  String responseBody;
  serializeJson(statusDoc, responseBody);
  server.send(200, "application/json; charset=utf-8", responseBody);
}

void handleNotFound() {
  sendJsonResponse(false, "http", "Маршрут не найден", 404);
}

void connectWifiBlocking() {
  WiFi.mode(WIFI_STA);
  WiFi.hostname(DEVICE_ID);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  const uint32_t startedAt = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - startedAt < 30000) {
    delay(300);
  }
}

void ensureWifiConnected() {
  if (WiFi.status() == WL_CONNECTED) {
    return;
  }
  if (millis() - lastWifiReconnectAt < WIFI_RECONNECT_INTERVAL_MS) {
    return;
  }
  lastWifiReconnectAt = millis();
  WiFi.disconnect();
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
}

void setupHttpServer() {
  server.on("/status", HTTP_GET, handleStatusGet);
  server.on("/scenario", HTTP_POST, handleScenarioPost);
  server.onNotFound(handleNotFound);
  server.begin();
}

void setup() {
  Serial.begin(SERIAL_BAUD_RATE);

  FastLED.addLeds<WS2812B, PIN_CHANNEL_1, GRB>(strip1, LEDS_PER_CHANNEL);
  FastLED.addLeds<WS2812B, PIN_CHANNEL_2, GRB>(strip2, LEDS_PER_CHANNEL);
  FastLED.addLeds<WS2812B, PIN_CHANNEL_3, GRB>(strip3, LEDS_PER_CHANNEL);
  FastLED.addLeds<WS2812B, PIN_CHANNEL_4, GRB>(strip4, LEDS_PER_CHANNEL);
  FastLED.addLeds<WS2812B, PIN_CHANNEL_5, GRB>(strip5, LEDS_PER_CHANNEL);

  applyBrightnessPercent(DEFAULT_BRIGHTNESS_PERCENT);
  setAllLedsColor(CRGB::Black);
  FastLED.show();

  connectWifiBlocking();
  setupHttpServer();
}

void loop() {
  server.handleClient();
  ensureWifiConnected();
}
