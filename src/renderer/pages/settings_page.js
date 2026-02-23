import React from 'react';
import {
  Box,
  Card,
  CardBody,
  Checkbox,
  Heading,
  Stack,
  Text,
} from '@chakra-ui/react';
import McuConnectionPanel from '../components/mcu_connection_panel';
import {
  WEMOS_BOARD_PROFILE,
  WEMOS_LED_CHANNELS,
  WEMOS_LED_PIN_OPTIONS,
} from '../hooks/use_app_settings';

function SettingsPage({ settingsApi, mcu }) {
  return (
    <Box>
      <Stack spacing={4} maxW="920px">
        <Card>
          <CardBody>
            <Stack spacing={1}>
              <Heading size="sm">Настройки приложения</Heading>
              <Text fontSize="sm" color="slate.600">
                Общие параметры доступны здесь и остаются на рабочих экранах для
                быстрого доступа
              </Text>
            </Stack>
          </CardBody>
        </Card>

        <McuConnectionPanel
          mcu={mcu}
          transportMode={settingsApi.settings.mcu.transport}
          onChangeTransportMode={settingsApi.setMcuTransport}
          protocolMode={settingsApi.settings.mcu.protocolMode}
          onChangeProtocolMode={settingsApi.setMcuProtocolMode}
          usbDispatchMode={settingsApi.settings.mcu.usbDispatchMode}
          onChangeUsbDispatchMode={settingsApi.setMcuUsbDispatchMode}
          ledBrightnessPercent={settingsApi.settings.mcu.ledBrightnessPercent}
          onChangeLedBrightnessPercent={settingsApi.setMcuLedBrightnessPercent}
          baudRate={settingsApi.settings.mcu.baudRate}
          onChangeBaudRate={settingsApi.setMcuBaudRate}
          boardProfile={settingsApi.settings.mcu.boardProfile}
          ledPinMap={settingsApi.settings.mcu.ledPinMap}
          pinOptions={WEMOS_LED_PIN_OPTIONS}
          channelLabels={WEMOS_LED_CHANNELS}
          allowD0={settingsApi.settings.mcu.allowD0}
          onChangeAllowD0={settingsApi.setMcuAllowD0}
          onChangeLedPin={settingsApi.setMcuLedPin}
          wifiSettings={settingsApi.settings.mcu.wifi}
          onChangeWifiTargets={settingsApi.setMcuWifiTargets}
          onChangeWifiProtocol={settingsApi.setMcuWifiProtocol}
          onChangeWifiPort={settingsApi.setMcuWifiPort}
          onChangeWifiConnectPath={settingsApi.setMcuWifiConnectPath}
          onChangeWifiSendPath={settingsApi.setMcuWifiSendPath}
          onChangeWifiTimeoutMs={settingsApi.setMcuWifiTimeoutMs}
          testLedColor={settingsApi.settings.mcu.testLedColor}
          onChangeTestLedColor={settingsApi.setMcuTestLedColor}
          title="Настройки подключения костюмов (МК)"
        />

        {settingsApi.settings.mcu.boardProfile === WEMOS_BOARD_PROFILE && (
          <Card>
            <CardBody>
              <Text fontSize="sm" color="slate.600">
                Подготовлен профиль Wemos D1 mini (ESP8266MOD / 2.4 GHz).
                Текущая карта пинов используется при формировании данных
                передачи на МК.
              </Text>
            </CardBody>
          </Card>
        )}

        <Card>
          <CardBody>
            <Stack spacing={2}>
              <Text fontWeight="bold">Настройки редактора паттернов</Text>
              <Checkbox
                isChecked={settingsApi.settings.patternEditor.showAllGroups}
                onChange={(event) =>
                  settingsApi.setPatternShowAllGroups(event.target.checked)
                }
              >
                Показывать все группы в таймлайне по умолчанию
              </Checkbox>
            </Stack>
          </CardBody>
        </Card>
      </Stack>
    </Box>
  );
}

export default SettingsPage;
