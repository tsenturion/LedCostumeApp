#include <ArduinoJson.h>
#include <ESP8266WebServer.h>
#include <ESP8266WiFi.h>
#include <user_interface.h>
#include <FastLED.h>
#include <LittleFS.h>

// Порядок цветовых каналов ленты. Для большинства WS2812B это GRB.
// Если красный/синий отображаются некорректно, временно проверьте RGB.
#define LED_COLOR_ORDER GRB

static const char* WIFI_SSID = "YOUR_WIFI_SSID";
static const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";
static const char* DEVICE_ID = "wemos-led-01";
static const uint16_t HTTP_PORT = 80;
static const char* FIRMWARE_BUILD = "wifi-http-json-v1.13";

static const uint32_t SERIAL_BAUD_RATE = 115200;
static const uint8_t CHANNEL_COUNT = 5;
static const uint16_t LEDS_PER_CHANNEL = 10;

static const uint8_t PIN_CHANNEL_1 = D8;
static const uint8_t PIN_CHANNEL_2 = D7;
static const uint8_t PIN_CHANNEL_3 = D6;
static const uint8_t PIN_CHANNEL_4 = D5;
static const uint8_t PIN_CHANNEL_5 = D1;

static const uint16_t DEFAULT_FRAME_MS = 200;
static const uint8_t DEFAULT_BRIGHTNESS_PERCENT = 35;
static const uint32_t WIFI_CONNECT_TIMEOUT_MS = 20000;
static const uint32_t WIFI_RETRY_INTERVAL_MS = 5000;
static const bool FORCE_CPU_160_MHZ = false;

static const char* WIFI_CONFIG_FILE_PATH = "/wifi_config.json";
static const char* PROVISION_AP_PASSWORD = "ledcostume";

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

bool littleFsReady = false;
bool provisioningMode = false;
bool streamPlayMode = false;

uint16_t streamFrameMs = DEFAULT_FRAME_MS;
uint32_t lastFrameAppliedAt = 0;
uint32_t lastWifiRetryAt = 0;
uint8_t currentBrightnessPercent = DEFAULT_BRIGHTNESS_PERCENT;

String runtimeDeviceId = DEVICE_ID;
String activeSsid = "";
String activePassword = "";
String provisionApSsid = "";

const char* getLedColorOrderName() {
#if LED_COLOR_ORDER == GRB
  return "GRB";
#elif LED_COLOR_ORDER == RGB
  return "RGB";
#elif LED_COLOR_ORDER == BRG
  return "BRG";
#elif LED_COLOR_ORDER == RBG
  return "RBG";
#elif LED_COLOR_ORDER == GBR
  return "GBR";
#elif LED_COLOR_ORDER == BGR
  return "BGR";
#else
  return "UNKNOWN";
#endif
}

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

bool isTemplateWifiValue(const String& value) {
  const String normalized = String(value);
  return normalized.length() == 0 || normalized.startsWith("YOUR_WIFI_");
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
    for (uint16_t ledIndex = 0; ledIndex < LEDS_PER_CHANNEL; ledIndex++) {
      channelLeds[channelIndex][ledIndex] = color;
    }
  }
}

void showLedsStable() {
  // Поведение совпадает с self-test: один show на кадр.
  FastLED.show();
  delay(0);
}

void clearAllLedsReliable(uint8_t passes = 3, uint8_t pauseMs = 2) {
  const uint8_t safePasses = passes < 1 ? 1 : passes;
  for (uint8_t passIndex = 0; passIndex < safePasses; passIndex++) {
    setAllLedsColor(CRGB::Black);
    showLedsStable();
    if (pauseMs > 0) {
      delay(pauseMs);
    }
  }
}

void prepareLedPinsSafeState() {
  pinMode(PIN_CHANNEL_1, OUTPUT);
  pinMode(PIN_CHANNEL_2, OUTPUT);
  pinMode(PIN_CHANNEL_3, OUTPUT);
  pinMode(PIN_CHANNEL_4, OUTPUT);
  pinMode(PIN_CHANNEL_5, OUTPUT);
  digitalWrite(PIN_CHANNEL_1, LOW);
  digitalWrite(PIN_CHANNEL_2, LOW);
  digitalWrite(PIN_CHANNEL_3, LOW);
  digitalWrite(PIN_CHANNEL_4, LOW);
  digitalWrite(PIN_CHANNEL_5, LOW);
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

JsonObject resolveScenarioFrameChannels(JsonObject frameObject) {
  JsonObject channels = frameObject["channels"].as<JsonObject>();
  if (!channels.isNull()) {
    return channels;
  }

  JsonObject nestedFrame = frameObject["frame"].as<JsonObject>();
  if (!nestedFrame.isNull()) {
    return nestedFrame;
  }

  return frameObject;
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

bool loadWifiConfigFromFs(String& ssidOut,
                          String& passwordOut,
                          String& deviceIdOut) {
  if (!littleFsReady || !LittleFS.exists(WIFI_CONFIG_FILE_PATH)) {
    return false;
  }

  File configFile = LittleFS.open(WIFI_CONFIG_FILE_PATH, "r");
  if (!configFile) {
    return false;
  }

  DynamicJsonDocument doc(768);
  const DeserializationError error = deserializeJson(doc, configFile);
  configFile.close();
  if (error) {
    return false;
  }

  ssidOut = String(doc["ssid"] | "");
  passwordOut = String(doc["password"] | "");
  deviceIdOut = String(doc["deviceId"] | DEVICE_ID);
  ssidOut.trim();
  passwordOut.trim();
  deviceIdOut.trim();

  if (ssidOut.length() == 0) {
    return false;
  }

  if (deviceIdOut.length() == 0) {
    deviceIdOut = DEVICE_ID;
  }

  return true;
}

bool saveWifiConfigToFs(const String& ssid,
                        const String& password,
                        const String& deviceId) {
  if (!littleFsReady) {
    return false;
  }

  File configFile = LittleFS.open(WIFI_CONFIG_FILE_PATH, "w");
  if (!configFile) {
    return false;
  }

  DynamicJsonDocument doc(768);
  doc["ssid"] = ssid;
  doc["password"] = password;
  doc["deviceId"] = deviceId;

  const size_t bytesWritten = serializeJson(doc, configFile);
  configFile.close();
  return bytesWritten > 0;
}

void clearWifiConfigFromFs() {
  if (!littleFsReady) {
    return;
  }
  if (LittleFS.exists(WIFI_CONFIG_FILE_PATH)) {
    LittleFS.remove(WIFI_CONFIG_FILE_PATH);
  }
}

bool connectToWifiStation(const String& ssid,
                          const String& password,
                          uint32_t timeoutMs) {
  WiFi.mode(WIFI_STA);
  WiFi.setSleepMode(WIFI_NONE_SLEEP);
  WiFi.begin(ssid.c_str(), password.c_str());

  const uint32_t startedAt = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - startedAt < timeoutMs) {
    delay(250);
  }

  return WiFi.status() == WL_CONNECTED;
}

void startProvisioningApMode() {
  String chipId = String(ESP.getChipId(), HEX);
  chipId.toUpperCase();
  provisionApSsid = String("WEMOS-PROV-") + chipId;

  WiFi.mode(WIFI_AP_STA);
  WiFi.setSleepMode(WIFI_NONE_SLEEP);
  WiFi.softAP(provisionApSsid.c_str(), PROVISION_AP_PASSWORD);
  provisioningMode = true;
}

void stopProvisioningApMode() {
  WiFi.softAPdisconnect(true);
  provisioningMode = false;
}

void setRuntimeIdentity(const String& deviceId) {
  const String normalized = String(deviceId);
  runtimeDeviceId = normalized.length() > 0 ? normalized : String(DEVICE_ID);
}

void sendJsonResponse(bool ok,
                      const String& type,
                      const String& message,
                      int statusCode,
                      int frameIndex = -1) {
  DynamicJsonDocument responseDoc(768);
  responseDoc["ok"] = ok;
  responseDoc["type"] = type;
  responseDoc["message"] = message;
  responseDoc["deviceId"] = runtimeDeviceId;
  responseDoc["mode"] = provisioningMode ? "provisioning" : "runtime";
  responseDoc["staConnected"] = WiFi.status() == WL_CONNECTED;
  responseDoc["staIp"] = WiFi.localIP().toString();
  responseDoc["apSsid"] = provisionApSsid;
  responseDoc["apIp"] = WiFi.softAPIP().toString();
  responseDoc["brightnessPercent"] = currentBrightnessPercent;
  responseDoc["firmwareBuild"] = FIRMWARE_BUILD;
  responseDoc["ledColorOrder"] = getLedColorOrderName();
  if (frameIndex >= 0) {
    responseDoc["index"] = frameIndex;
  }

  String responseBody;
  serializeJson(responseDoc, responseBody);
  server.send(statusCode, "application/json; charset=utf-8", responseBody);
}

void sendFrameResponse(bool ok, int frameIndex, int statusCode) {
  StaticJsonDocument<160> responseDoc;
  responseDoc["ok"] = ok;
  responseDoc["type"] = "frame";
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
  applyChannelLedCounts(doc["channelLedCounts"]);
  setAllLedsColor(CRGB::Black);
  showLedsStable();
  lastFrameAppliedAt = millis();
  sendJsonResponse(true, "start", "Готово", 200);
}

void handleFrame(JsonDocument& doc) {
  JsonObject channels = resolveFrameChannels(doc);
  const int frameIndex = doc["index"] | -1;
  if (channels.isNull()) {
    sendFrameResponse(false, frameIndex, 400);
    return;
  }

  // В режиме upload только принимаем кадры, без вывода на ленту.
  if (!streamPlayMode) {
    sendFrameResponse(true, frameIndex, 200);
    return;
  }

  // Для HTTP-потока темп кадра задается на стороне приложения,
  // чтобы не держать запрос открытым лишнее время на ESP8266.
  applyFrameChannels(channels);
  showLedsStable();
  // Дополнительный show повышает стабильность цепочки WS2812,
  // когда Wi-Fi и вывод ленты идут одновременно.
  delay(1);
  showLedsStable();
  lastFrameAppliedAt = millis();

  sendFrameResponse(true, frameIndex, 200);
}

void handleEnd() {
  streamPlayMode = false;
  streamFrameMs = DEFAULT_FRAME_MS;
  clearAllLedsReliable(4, 3);
  sendJsonResponse(true, "end", "Поток завершен", 200);
}

void handleTestLed(JsonDocument& doc) {
  applyBrightnessFromJson(doc);
  // Для теста LED используем только поле color, чтобы исключить влияние
  // разбора кадров и проверить чисто канал вывода в ленты.
  const String colorHex = extractColorToken(doc["color"]);
  setAllLedsColor(CRGB::Black);
  showLedsStable();
  delay(6);
  setAllLedsColor(parseHexColor(colorHex.length() > 0 ? colorHex : "FF5500"));
  showLedsStable();
  sendJsonResponse(true, "test-led", "Цвет применен", 200);
}

void handleFullScenario(JsonDocument& doc) {
  JsonArray framesArray = doc["frames"].as<JsonArray>();
  if (framesArray.isNull() || framesArray.size() == 0) {
    sendJsonResponse(false, "scenario", "В payload нет frames", 400);
    return;
  }

  applyBrightnessFromJson(doc);
  const String mode = String(doc["mode"] | "upload");
  streamPlayMode = mode == "play";
  streamFrameMs =
    static_cast<uint16_t>(doc["frameMs"] | static_cast<int>(DEFAULT_FRAME_MS));
  if (streamFrameMs == 0) {
    streamFrameMs = DEFAULT_FRAME_MS;
  }
  applyChannelLedCounts(doc["channelLedCounts"]);

  setAllLedsColor(CRGB::Black);
  showLedsStable();
  lastFrameAppliedAt = millis();

  for (uint16_t frameIndex = 0; frameIndex < framesArray.size(); frameIndex++) {
    JsonObject frameObject = framesArray[frameIndex].as<JsonObject>();
    if (frameObject.isNull()) {
      continue;
    }
    JsonObject frameChannels = resolveScenarioFrameChannels(frameObject);
    if (frameChannels.isNull()) {
      continue;
    }
    if (!streamPlayMode) {
      continue;
    }
    applyFrameDelayIfNeeded();
    applyFrameChannels(frameChannels);
    showLedsStable();
    lastFrameAppliedAt = millis();
  }

  streamPlayMode = false;
  streamFrameMs = DEFAULT_FRAME_MS;
  clearAllLedsReliable(4, 3);
  sendJsonResponse(true, "scenario", "Сценарий применен", 200);
}

void handleStatusGet() {
  DynamicJsonDocument statusDoc(1024);
  statusDoc["ok"] = true;
  statusDoc["deviceId"] = runtimeDeviceId;
  statusDoc["mode"] = provisioningMode ? "provisioning" : "runtime";
  statusDoc["staConnected"] = WiFi.status() == WL_CONNECTED;
  statusDoc["staSsid"] = WiFi.SSID();
  statusDoc["staIp"] = WiFi.localIP().toString();
  statusDoc["apSsid"] = provisionApSsid;
  statusDoc["apIp"] = WiFi.softAPIP().toString();
  statusDoc["rssi"] = WiFi.RSSI();
  statusDoc["uptimeMs"] = millis();
  statusDoc["freeHeap"] = ESP.getFreeHeap();
  statusDoc["brightnessPercent"] = currentBrightnessPercent;
  statusDoc["firmwareBuild"] = FIRMWARE_BUILD;
  statusDoc["ledColorOrder"] = getLedColorOrderName();
  statusDoc["configStored"] =
    littleFsReady && LittleFS.exists(WIFI_CONFIG_FILE_PATH);

  String responseBody;
  serializeJson(statusDoc, responseBody);
  server.send(200, "application/json; charset=utf-8", responseBody);
}

void handleProvisionStatusGet() {
  handleStatusGet();
}

void handleProvisionConfigPost() {
  if (!server.hasArg("plain")) {
    sendJsonResponse(false, "provision", "Пустой HTTP body", 400);
    return;
  }

  DynamicJsonDocument doc(1024);
  const DeserializationError error = deserializeJson(doc, server.arg("plain"));
  if (error) {
    sendJsonResponse(false,
                     "provision",
                     String("json parse error: ") + error.c_str(),
                     400);
    return;
  }

  String nextSsid = String(doc["ssid"] | "");
  String nextPassword = String(doc["password"] | "");
  String nextDeviceId = String(doc["deviceId"] | runtimeDeviceId);
  const bool applyNow = doc["applyNow"] | true;

  nextSsid.trim();
  nextPassword.trim();
  nextDeviceId.trim();

  if (nextSsid.length() == 0) {
    sendJsonResponse(false, "provision", "SSID обязателен", 400);
    return;
  }

  if (nextDeviceId.length() == 0) {
    nextDeviceId = runtimeDeviceId;
  }

  const bool saved = saveWifiConfigToFs(nextSsid, nextPassword, nextDeviceId);
  if (!saved) {
    sendJsonResponse(false,
                     "provision",
                     "Не удалось сохранить конфиг Wi-Fi",
                     500);
    return;
  }

  activeSsid = nextSsid;
  activePassword = nextPassword;
  setRuntimeIdentity(nextDeviceId);

  bool connected = WiFi.status() == WL_CONNECTED;
  if (applyNow) {
    connected =
      connectToWifiStation(activeSsid, activePassword, WIFI_CONNECT_TIMEOUT_MS);
    if (connected) {
      stopProvisioningApMode();
    } else {
      startProvisioningApMode();
    }
  }

  sendJsonResponse(
    true,
    "provision",
    connected ? "Wi-Fi конфиг сохранен и подключен"
              : "Wi-Fi конфиг сохранен. Плата в режиме первичной настройки",
    200);
}

void handleProvisionClearPost() {
  clearWifiConfigFromFs();
  activeSsid = "";
  activePassword = "";
  streamPlayMode = false;
  streamFrameMs = DEFAULT_FRAME_MS;
  setAllLedsColor(CRGB::Black);
  showLedsStable();
  startProvisioningApMode();
  sendJsonResponse(true, "provision-clear", "Конфиг очищен", 200);
}

void handleProvisionRestartPost() {
  sendJsonResponse(true, "provision-restart", "Перезапуск", 200);
  delay(300);
  ESP.restart();
}

void handleScenarioPost() {
  if (!server.hasArg("plain")) {
    sendJsonResponse(false, "scenario", "Пустой HTTP body", 400);
    return;
  }

  if (WiFi.status() != WL_CONNECTED) {
    sendJsonResponse(false,
                     "scenario",
                     "МК не подключен к рабочей Wi-Fi сети",
                     503);
    return;
  }

  DynamicJsonDocument doc(12288);
  const String body = server.arg("plain");
  const DeserializationError parseError = deserializeJson(doc, body);
  if (parseError) {
    sendJsonResponse(false,
                     "scenario",
                     String("json parse error: ") + parseError.c_str(),
                     400);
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
    if (type == "ping") {
      sendJsonResponse(true, "pong", "pong", 200);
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

void handleNotFound() {
  sendJsonResponse(false, "http", "Маршрут не найден", 404);
}

void ensureWifiRuntimeReconnect() {
  if (activeSsid.length() == 0 || provisioningMode) {
    return;
  }
  if (WiFi.status() == WL_CONNECTED) {
    return;
  }
  if (millis() - lastWifiRetryAt < WIFI_RETRY_INTERVAL_MS) {
    return;
  }
  lastWifiRetryAt = millis();
  WiFi.mode(WIFI_STA);
  WiFi.begin(activeSsid.c_str(), activePassword.c_str());
}

void setupHttpServer() {
  server.on("/status", HTTP_GET, handleStatusGet);
  server.on("/scenario", HTTP_POST, handleScenarioPost);
  server.on("/provision/status", HTTP_GET, handleProvisionStatusGet);
  server.on("/provision/config", HTTP_POST, handleProvisionConfigPost);
  server.on("/provision/clear", HTTP_POST, handleProvisionClearPost);
  server.on("/provision/restart", HTTP_POST, handleProvisionRestartPost);
  server.onNotFound(handleNotFound);
  server.begin();
}

void setup() {
  Serial.begin(SERIAL_BAUD_RATE);
  if (FORCE_CPU_160_MHZ && system_get_cpu_freq() < 160) {
    system_update_cpu_freq(SYS_CPU_160MHZ);
  }
  prepareLedPinsSafeState();
  delay(20);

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
  // Без цветовой коррекции проще диагностировать реальные RGB-каналы ленты.
  FastLED.setCorrection(UncorrectedColor);
  FastLED.setTemperature(UncorrectedTemperature);
  // Отключаем dithering для стабильной цветопередачи на низкой яркости.
  FastLED.setDither(0);
  applyBrightnessPercent(DEFAULT_BRIGHTNESS_PERCENT);
  for (uint8_t pass = 0; pass < 3; pass++) {
    setAllLedsColor(CRGB::Black);
    showLedsStable();
    delay(15);
  }

  WiFi.persistent(false);
  WiFi.setSleepMode(WIFI_NONE_SLEEP);

  littleFsReady = LittleFS.begin();

  String fsSsid;
  String fsPassword;
  String fsDeviceId;
  const bool hasFsConfig =
    loadWifiConfigFromFs(fsSsid, fsPassword, fsDeviceId);
  const bool hasCompiledDefaults = !isTemplateWifiValue(String(WIFI_SSID));

  if (hasFsConfig) {
    activeSsid = fsSsid;
    activePassword = fsPassword;
    setRuntimeIdentity(fsDeviceId);
  } else if (hasCompiledDefaults) {
    activeSsid = String(WIFI_SSID);
    activePassword = String(WIFI_PASSWORD);
    setRuntimeIdentity(String(DEVICE_ID));
  } else {
    activeSsid = "";
    activePassword = "";
    setRuntimeIdentity(String(DEVICE_ID));
  }

  bool connected = false;
  if (activeSsid.length() > 0) {
    connected =
      connectToWifiStation(activeSsid, activePassword, WIFI_CONNECT_TIMEOUT_MS);
  }

  if (connected) {
    provisioningMode = false;
  } else {
    startProvisioningApMode();
  }

  setupHttpServer();
}

void loop() {
  server.handleClient();
  ensureWifiRuntimeReconnect();
}
