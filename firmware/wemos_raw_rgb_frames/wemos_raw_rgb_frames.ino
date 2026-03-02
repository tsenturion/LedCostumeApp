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

void sendAck(const String& text) {
  Serial.println(String("ACK ") + text);
}

void sendError(const String& errorText) {
  Serial.println(String("ERROR ") + errorText);
}

void setAllLedsColor(const CRGB& color) {
  for (uint8_t channelIndex = 0; channelIndex < CHANNEL_COUNT; channelIndex++) {
    for (uint16_t ledIndex = 0; ledIndex < channelLedCounts[channelIndex]; ledIndex++) {
      channelLeds[channelIndex][ledIndex] = color;
    }
  }
}

int splitToken(
  const String& source,
  char delimiter,
  int tokenIndex,
  int startOffset,
  String& tokenOut) {
  int currentToken = 0;
  int tokenStart = startOffset;
  for (int i = startOffset; i <= source.length(); i++) {
    const bool isDelimiter = i == source.length() || source.charAt(i) == delimiter;
    if (!isDelimiter) {
      continue;
    }
    if (currentToken == tokenIndex) {
      tokenOut = source.substring(tokenStart, i);
      return i + 1;
    }
    currentToken += 1;
    tokenStart = i + 1;
  }
  tokenOut = "";
  return -1;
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

void handleStartLine(const String& line) {
  String modeToken;
  String frameMsToken;
  int nextOffset = splitToken(line, '|', 1, 0, modeToken);
  if (nextOffset < 0) {
    sendError("bad START mode");
    return;
  }
  nextOffset = splitToken(line, '|', 0, nextOffset, frameMsToken);
  if (nextOffset < 0) {
    sendError("bad START frameMs");
    return;
  }

  streamPlayMode = modeToken == "play";
  streamFrameMs = static_cast<uint16_t>(frameMsToken.toInt());
  if (streamFrameMs == 0) {
    streamFrameMs = 200;
  }
  lastFrameAppliedAt = millis();

  sendAck("START");
}

void handleFrameLine(const String& line) {
  applyFrameDelayIfNeeded();

  int cursor = 0;
  String token;
  cursor = splitToken(line, '|', 0, cursor, token);
  if (cursor < 0 || token != "FRAME") {
    sendError("bad FRAME prefix");
    return;
  }

  cursor = splitToken(line, '|', 0, cursor, token);
  if (cursor < 0) {
    sendError("bad FRAME index");
    return;
  }
  const int frameIndex = token.toInt();

  for (uint8_t channelIndex = 0; channelIndex < CHANNEL_COUNT; channelIndex++) {
    String channelChunk;
    cursor = splitToken(line, '|', 0, cursor, channelChunk);
    if (cursor < 0 && channelIndex < CHANNEL_COUNT - 1) {
      sendError("bad FRAME chunk");
      return;
    }

    uint16_t ledIndex = 0;
    int colorCursor = 0;
    while (ledIndex < channelLedCounts[channelIndex]) {
      String colorToken;
      int nextColorOffset = splitToken(channelChunk, ',', 0, colorCursor, colorToken);
      if (nextColorOffset < 0) {
        if (colorCursor >= channelChunk.length()) {
          break;
        }
        colorToken = channelChunk.substring(colorCursor);
        colorToken.trim();
        colorCursor = channelChunk.length();
      } else {
        colorCursor = nextColorOffset;
      }

      if (colorToken.length() > 0) {
        channelLeds[channelIndex][ledIndex] = parseHexColor(colorToken);
      } else {
        channelLeds[channelIndex][ledIndex] = CRGB::Black;
      }
      ledIndex += 1;

      if (nextColorOffset < 0) {
        break;
      }
    }
    while (ledIndex < channelLedCounts[channelIndex]) {
      channelLeds[channelIndex][ledIndex] = CRGB::Black;
      ledIndex += 1;
    }
  }

  FastLED.show();
  lastFrameAppliedAt = millis();
  sendAck(String("FRAME ") + frameIndex);
}

void handleEndLine() {
  streamPlayMode = false;
  streamFrameMs = 200;
  sendAck("END");
}

void handleIncomingLine(const String& line) {
  if (line.startsWith("START|")) {
    handleStartLine(line);
    return;
  }
  if (line.startsWith("FRAME|")) {
    handleFrameLine(line);
    return;
  }
  if (line.startsWith("END|")) {
    handleEndLine();
    return;
  }
  if (line.startsWith("PING")) {
    sendAck("PONG");
    return;
  }

  sendError("unsupported command");
}

void readSerialLines() {
  while (Serial.available() > 0) {
    const char nextChar = static_cast<char>(Serial.read());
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
    if (serialLineBuffer.length() > 9000) {
      serialLineBuffer = "";
      sendError("line too long");
    }
  }
}

void setup() {
  Serial.begin(SERIAL_BAUD_RATE);
  FastLED.setBrightness(255);
  // Отключаем dithering для предсказуемого цвета при малой яркости.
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

  sendAck("READY");
}

void loop() {
  readSerialLines();
}
