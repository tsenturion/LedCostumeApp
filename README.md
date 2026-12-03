# LED Costume App

[![Сборка и тест](https://github.com/tsenturion/LedCostumeApp/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/tsenturion/LedCostumeApp/actions/workflows/ci.yml)

Десктопное приложение для проектирования LED-костюмов и воспроизведения световых сценариев на Wemos D1 mini (ESP8266). Редактор связывает каналы WS2812B с геометрией костюма, а паттерны — с аудиодорожкой. Electron компилирует сценарий в RGB-кадры с шагом **200 мс (5 кадров/с)** и передаёт их на одну или несколько плат.

[Архитектура](#архитектура) · [Локальная разработка](#локальная-разработка) · [Форматы данных](#форматы-данных) · [Стенд и диагностика](docs/hardware.md)

## Архитектура

```mermaid
flowchart LR
    UI["React<br/>Редакторы и предпросмотр"] --> IPC["Electron preload<br/>window.electron"]
    IPC --> Main["Electron main<br/>Компиляция сценария"]
    Main <--> Data["data/<br/>Сценарии, паттерны, костюмы, аудио"]
    Main -->|"USB Serial"| ESP["ESP8266 → WS2812B"]
    Main -->|"Wi-Fi HTTP"| ESP
```

| Код | Ответственность |
| --- | --- |
| [`src/renderer/`](src/renderer/) | React 18 и Chakra UI, редакторы, предпросмотр и генерация паттернов из аудио через Web Audio API. WaveSurfer отображает аудиодорожку, Paper.js — развертку костюма. |
| [`src/main/preload.ts`](src/main/preload.ts) | Мост `contextBridge` для файловых операций и управления платами. |
| [`src/main/main.ts`](src/main/main.ts) | Обработчики IPC, компиляция паттернов в кадры, отправка и остановка сценариев, ZIP-экспорт, диагностика. |
| [`firmware/`](firmware/) | Arduino-скетчи для ESP8266, декодирование кадров и управление лентами через FastLED. |
| [`.erb/configs/`](.erb/configs/) | Конфигурации Webpack для процессов main, preload и renderer. |

## Локальная разработка

Для сборки используйте Windows и Node.js 24 с npm. Для редакторов, предпросмотра и теста платы не нужны. Команды запускаются из корня репозитория, где приложение ищет каталог `data/`.

```powershell
git clone https://github.com/tsenturion/LedCostumeApp.git
cd LedCostumeApp
$env:SKIP_CH340_DRIVER = 'true'
npm ci
Remove-Item Env:SKIP_CH340_DRIVER
npm start
```

`npm ci` использует [`package-lock.json`](package-lock.json), создаёт `release/app/package.json` и собирает зависимости renderer для режима разработки. Dev-сервер слушает порт `1212`, его можно изменить переменной `PORT`. Для USB Serial нужен драйвер CH340. Если он не установлен, `npm run setup:ch340` загрузит установщик в `tools/drivers/ch340/`.

| Команда | Результат |
| --- | --- |
| `npm run build` | Production-бандлы main, preload и renderer в `release/app/dist/`. |
| `npm test -- --runInBand --runTestsByPath src/__tests__/App.test.tsx` | Smoke-тест рендеринга в Jest после `npm run build`. |
| `npm run lint` | Статическая проверка ESLint. |
| `npm run package` | Локальная упаковка через electron-builder. На Windows создаётся NSIS-установщик в `release/build/`. |

[GitHub Actions](.github/workflows/ci.yml) выполняет `npm ci`, production-сборку и smoke-тест на Windows при push в `main` и для pull request.

## Форматы данных

| Сущность | Контракт | Пример |
| --- | --- | --- |
| Костюм | JSON версии `2`. `template.parts` описывает геометрию, `parts` задаёт каналы, количество и координаты LED. | [`wemos_suit_01.json`](data/costumes/wemos_suit_01.json) |
| Паттерн | Ссылки на костюм и трек, `pattern.seqs` со списками LED и сегментами `{ start, end, color }`. Время в миллисекундах, цвет в формате `#RRGGBB`. | [`wemos_pattern_single_01.json`](data/patterns/wemos_pattern_single_01.json) |
| Сценарий | Массив строк. В каждой строке задан костюм, порядок паттернов и паузы `pause_len` в миллисекундах. | [Один костюм](data/scenarios/scenario_wemos_1_suit.json) · [Пять костюмов](data/scenarios/scenario_wemos_5_suits.json) |

## Протоколы ESP8266

| Транспорт | Протокол | Прошивка |
| --- | --- | --- |
| USB Serial на Windows, `115200` бод | `json-frames-v1`, одно JSON-сообщение на строку | [`wemos_json_frames`](firmware/wemos_json_frames/) |
| USB Serial на Windows, `115200` бод | `rgb-frames-v1`, текстовые записи `START`, `FRAME`, `END` | [`wemos_raw_rgb_frames`](firmware/wemos_raw_rgb_frames/) |
| Wi-Fi, HTTP/80 | `GET /status` для проверки связи, `POST /scenario` для отправки JSON-кадров | [`wemos_wifi_http_json`](firmware/wemos_wifi_http_json/) |

Профиль `wemos-d1-mini-esp8266` задаёт пять каналов по десять светодиодов. Каналы с 1 по 5 соответствуют пинам `D8`, `D7`, `D6`, `D5` и `D1`. Контракт сообщений, настройка прошивки и проверка на плате описаны в [документации стенда](docs/hardware.md).
