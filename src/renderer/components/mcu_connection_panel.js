import React, { useCallback } from 'react';
import {
  Badge,
  Box,
  Button,
  Card,
  CardBody,
  Checkbox,
  FormControl,
  FormLabel,
  HStack,
  Input,
  Select,
  SimpleGrid,
  Stack,
  Textarea,
  Text,
  useToast,
} from '@chakra-ui/react';
import { hasPath } from '../../utils';

function McuConnectionPanel({
  mcu,
  baudRate,
  onChangeBaudRate,
  boardProfile,
  ledPinMap,
  pinOptions = [],
  channelLabels = [],
  allowD0 = true,
  onChangeAllowD0,
  onChangeLedPin,
  transportMode = 'serial-powershell',
  onChangeTransportMode,
  protocolMode = 'json-frames-v1',
  onChangeProtocolMode,
  usbDispatchMode = 'sequential',
  onChangeUsbDispatchMode,
  ledBrightnessPercent = 60,
  onChangeLedBrightnessPercent,
  wifiSettings = null,
  onChangeWifiTargets,
  onChangeWifiProtocol,
  onChangeWifiPort,
  onChangeWifiConnectPath,
  onChangeWifiSendPath,
  onChangeWifiTimeoutMs,
  testLedColor = '#FF5500',
  onChangeTestLedColor,
  title = '',
  compact = false,
}) {
  const toast = useToast();
  const isWifiTransport = String(transportMode || '') === 'wifi-http';
  const selectedOrConnectedPort =
    (hasPath(mcu.selectedPort) && mcu.selectedPort) ||
    (hasPath(mcu.status.portPath) && mcu.status.portPath) ||
    '';
  const connectedPorts = Array.isArray(mcu.status?.connectedPorts)
    ? mcu.status.connectedPorts
    : [];
  const connectedTargets = Array.isArray(mcu.status?.connectedTargets)
    ? mcu.status.connectedTargets
    : connectedPorts;
  const connectionStateLabel = (() => {
    if (mcu.isConnected && isWifiTransport && connectedTargets.length > 1) {
      return `Подключено Wi-Fi узлов: ${connectedTargets.length}`;
    }
    if (mcu.isConnected && !isWifiTransport && connectedPorts.length > 1) {
      return `Подключено USB-портов: ${connectedPorts.length}`;
    }
    if (isWifiTransport && connectedTargets.length > 0) {
      return connectedTargets[0];
    }
    if (hasPath(selectedOrConnectedPort)) {
      return selectedOrConnectedPort;
    }
    return 'Порт не выбран';
  })();

  const handleRefreshPorts = useCallback(async () => {
    if (isWifiTransport) {
      return;
    }

    const result = await mcu.refreshPorts();
    if (!result?.success) {
      toast({
        title: 'Не удалось получить список портов',
        description: String(result?.error || 'Неизвестная ошибка'),
        status: 'error',
        duration: 2200,
      });
      return;
    }

    if (Array.isArray(result?.ports) && result.ports.length === 0) {
      toast({
        title: 'COM-порты не найдены',
        description:
          'Проверьте USB-кабель, драйвер CH340 и закройте монитор порта в Arduino IDE.',
        status: 'warning',
        duration: 3200,
      });
    }
  }, [isWifiTransport, mcu, toast]);

  const handleConnect = useCallback(async () => {
    if (isWifiTransport && !hasPath(wifiSettings?.targets)) {
      toast({
        title: 'Не заданы Wi-Fi узлы',
        description: 'Укажите IP/host плат через запятую или новую строку',
        status: 'warning',
        duration: 2200,
      });
      return;
    }

    const targetPort = selectedOrConnectedPort;
    if (!isWifiTransport && !hasPath(targetPort)) {
      toast({
        title: 'Порт не выбран',
        description: 'Выберите USB Serial порт для подключения',
        status: 'warning',
        duration: 1800,
      });
      return;
    }

    const result = await mcu.connect({
      portPath: targetPort,
      baudRate,
      transport: transportMode,
      wifi: wifiSettings,
      usbDispatchMode,
    });
    if (!result?.success) {
      toast({
        title: 'Не удалось подключиться к МК',
        description: String(result?.error || 'Неизвестная ошибка'),
        status: 'error',
        duration: 2200,
      });
      return;
    }

    let resultTargets = [];
    if (Array.isArray(result?.connectedTargets)) {
      resultTargets = result.connectedTargets;
    } else if (Array.isArray(result?.status?.connectedTargets)) {
      resultTargets = result.status.connectedTargets;
    }
    let successDescription = `${targetPort} (${result?.status?.transport || 'transport'})`;
    if (isWifiTransport) {
      successDescription =
        resultTargets.length > 0
          ? `Подключено узлов: ${resultTargets.length}`
          : `Транспорт: ${result?.status?.transport || 'wifi-http'}`;
    }
    toast({
      title: isWifiTransport ? 'Wi-Fi узлы подключены' : 'Костюмы подключены',
      description: successDescription,
      status: 'success',
      duration: 1500,
    });
  }, [
    baudRate,
    isWifiTransport,
    mcu,
    selectedOrConnectedPort,
    toast,
    transportMode,
    usbDispatchMode,
    wifiSettings,
  ]);

  const handleConnectAllUsb = useCallback(async () => {
    const result = await mcu.connect({
      portPath: '__USB_ALL__',
      baudRate,
      transport: transportMode,
      usbDispatchMode,
    });
    if (!result?.success) {
      toast({
        title: 'Не удалось подключить USB-платы',
        description: String(result?.error || 'Неизвестная ошибка'),
        status: 'error',
        duration: 2400,
      });
      return;
    }

    let connectedCount = 0;
    if (Array.isArray(result?.connectedPorts)) {
      connectedCount = result.connectedPorts.length;
    } else if (Array.isArray(result?.status?.connectedPorts)) {
      connectedCount = result.status.connectedPorts.length;
    }
    toast({
      title: 'USB-платы подключены',
      description:
        connectedCount > 0
          ? `Подключено плат: ${connectedCount}`
          : 'Подключение выполнено',
      status: 'success',
      duration: 1800,
    });
  }, [baudRate, mcu, toast, transportMode, usbDispatchMode]);

  const handleDisconnect = useCallback(async () => {
    const result = await mcu.disconnect();
    if (!result?.success) {
      toast({
        title: 'Не удалось отключиться от МК',
        description: String(result?.error || 'Неизвестная ошибка'),
        status: 'error',
        duration: 2200,
      });
      return;
    }

    toast({
      title: 'МК отключен',
      status: 'info',
      duration: 1200,
    });
  }, [mcu, toast]);

  const handleTestLink = useCallback(async () => {
    if (!mcu?.testLink) {
      toast({
        title: 'MCU API недоступен',
        status: 'error',
        duration: 2000,
      });
      return;
    }

    if (isWifiTransport && !hasPath(wifiSettings?.targets)) {
      toast({
        title: 'Не заданы Wi-Fi узлы',
        description: 'Укажите IP/host плат через запятую или новую строку',
        status: 'warning',
        duration: 2200,
      });
      return;
    }

    if (!isWifiTransport && !hasPath(selectedOrConnectedPort)) {
      toast({
        title: 'Порт не выбран',
        description: 'Выберите COM-порт перед проверкой',
        status: 'warning',
        duration: 2000,
      });
      return;
    }

    const result = await mcu.testLink({
      portPath: selectedOrConnectedPort,
      baudRate,
      transport: transportMode,
      wifi: wifiSettings,
      usbDispatchMode,
    });
    if (!result?.success) {
      toast({
        title: 'Связь не подтверждена',
        description: String(result?.error || 'Неизвестная ошибка'),
        status: 'error',
        duration: 2600,
      });
      return;
    }

    toast({
      title: isWifiTransport ? 'Сетевой узел доступен' : 'COM-порт доступен',
      description: isWifiTransport
        ? `${String(result?.target || result?.transport || 'Wi-Fi')}. Проверена доступность узла.`
        : `${selectedOrConnectedPort} (${result?.transport || 'serial'}). Проверена доступность порта.`,
      status: 'success',
      duration: 2200,
    });
  }, [
    baudRate,
    isWifiTransport,
    mcu,
    selectedOrConnectedPort,
    toast,
    transportMode,
    usbDispatchMode,
    wifiSettings,
  ]);

  const handleTestLed = useCallback(async () => {
    if (!mcu?.testLed) {
      toast({
        title: 'MCU API недоступен',
        status: 'error',
        duration: 2000,
      });
      return;
    }

    if (!mcu.isConnected) {
      toast({
        title: 'МК не подключен',
        description: 'Сначала подключите порт или Wi-Fi узел',
        status: 'warning',
        duration: 2200,
      });
      return;
    }

    const result = await mcu.testLed({
      color: testLedColor,
      deviceConfig: {
        transport: transportMode,
        protocolMode,
        usbDispatchMode,
        ledBrightnessPercent,
        baudRate,
        boardProfile,
        ledPinMap,
        allowD0,
        wifi: wifiSettings,
      },
    });

    if (!result?.success) {
      toast({
        title: 'Тест LED не выполнен',
        description: String(result?.error || 'Неизвестная ошибка'),
        status: 'error',
        duration: 2800,
      });
      return;
    }

    toast({
      title: 'Тест LED отправлен',
      description:
        Array.isArray(result.sentPorts) && result.sentPorts.length > 0
          ? `Порты: ${result.sentPorts.join(', ')}`
          : result.portPath || 'Команда отправлена',
      status: 'success',
      duration: 2000,
    });
  }, [
    allowD0,
    baudRate,
    boardProfile,
    ledPinMap,
    mcu,
    protocolMode,
    usbDispatchMode,
    ledBrightnessPercent,
    testLedColor,
    toast,
    transportMode,
    wifiSettings,
  ]);

  const handleLaunchDriver = useCallback(async () => {
    if (!mcu?.launchDriver) {
      toast({
        title: 'MCU API недоступен',
        status: 'error',
        duration: 2000,
      });
      return;
    }

    const result = await mcu.launchDriver();
    if (!result?.success) {
      toast({
        title: 'Не удалось запустить CH340',
        description: String(result?.error || 'Неизвестная ошибка'),
        status: 'error',
        duration: 2600,
      });
      return;
    }

    toast({
      title: 'Запуск CH340 выполнен',
      description: hasPath(result?.driverPath)
        ? String(result.driverPath)
        : 'Проверьте окно установки драйвера',
      status: 'success',
      duration: 2600,
    });
  }, [mcu, toast]);

  const content = (
    <Stack spacing={compact ? 2 : 3}>
      {title ? (
        <Text fontWeight="bold" mb={compact ? 0 : 1}>
          {title}
        </Text>
      ) : null}

      <HStack spacing={2} flexWrap="wrap">
        <Badge colorScheme={mcu.isConnected ? 'green' : 'gray'} px={2} py={1}>
          {mcu.isConnected ? 'Подключено' : 'Не подключено'}
        </Badge>
        <Text fontSize="sm" color="slate.600">
          {connectionStateLabel}
        </Text>
      </HStack>

      {typeof onChangeTransportMode === 'function' ? (
        <FormControl maxW="300px">
          <FormLabel>Транспорт</FormLabel>
          <Select
            value={transportMode}
            onChange={(event) => onChangeTransportMode(event.target.value)}
          >
            <option value="serial-powershell">USB Serial (COM)</option>
            <option value="wifi-http">Wi-Fi (HTTP)</option>
          </Select>
        </FormControl>
      ) : null}

      {typeof onChangeProtocolMode === 'function' ? (
        <FormControl maxW="360px">
          <FormLabel>Протокол передачи</FormLabel>
          <Select
            value={protocolMode}
            onChange={(event) => onChangeProtocolMode(event.target.value)}
          >
            <option value="json-frames-v1">JSON-кадры (прошивка JSON)</option>
            <option value="rgb-frames-v1">RAW RGB-кадры (прошивка RGB)</option>
          </Select>
        </FormControl>
      ) : null}

      {!isWifiTransport && typeof onChangeUsbDispatchMode === 'function' ? (
        <FormControl maxW="360px">
          <FormLabel>Режим USB-операций</FormLabel>
          <Select
            value={usbDispatchMode}
            onChange={(event) => onChangeUsbDispatchMode(event.target.value)}
          >
            <option value="sequential">Последовательно (стабильнее)</option>
            <option value="parallel">Параллельно (быстрее)</option>
          </Select>
        </FormControl>
      ) : null}

      {!isWifiTransport ? (
        <FormControl>
          <FormLabel>USB Serial порт</FormLabel>
          <HStack>
            <Select
              placeholder="USB Serial (например COM3)"
              value={mcu.selectedPort}
              onChange={(event) => mcu.setSelectedPort(event.target.value)}
            >
              {mcu.ports.map((portEntry) => (
                <option key={portEntry.path} value={portEntry.path}>
                  {portEntry.name}
                </option>
              ))}
              {hasPath(mcu.status.portPath) &&
                !mcu.ports.some(
                  (portEntry) =>
                    String(portEntry.path).toLowerCase() ===
                    String(mcu.status.portPath).toLowerCase(),
                ) && (
                  <option value={mcu.status.portPath}>
                    {mcu.status.portPath}
                  </option>
                )}
            </Select>
            <Button
              variant="outline"
              isLoading={mcu.isLoadingPorts}
              onClick={handleRefreshPorts}
            >
              Обновить порты
            </Button>
            <Button
              variant="outline"
              isLoading={Boolean(mcu.isLaunchingDriver)}
              onClick={handleLaunchDriver}
            >
              Запустить CH340
            </Button>
          </HStack>
        </FormControl>
      ) : (
        <Stack spacing={2}>
          <FormControl>
            <FormLabel>Wi-Fi узлы (IP/host)</FormLabel>
            <Textarea
              value={String(wifiSettings?.targets || '')}
              onChange={(event) => onChangeWifiTargets?.(event.target.value)}
              minH="84px"
              placeholder="192.168.1.101, 192.168.1.102&#10;192.168.1.103"
            />
          </FormControl>
          <SimpleGrid columns={{ base: 1, md: 3 }} spacing={2}>
            <FormControl>
              <FormLabel fontSize="xs" mb={1}>
                Протокол
              </FormLabel>
              <Select
                value={String(wifiSettings?.protocol || 'http')}
                onChange={(event) => onChangeWifiProtocol?.(event.target.value)}
              >
                <option value="http">http</option>
                <option value="https">https</option>
              </Select>
            </FormControl>
            <FormControl>
              <FormLabel fontSize="xs" mb={1}>
                Порт
              </FormLabel>
              <Input
                type="number"
                value={Number(wifiSettings?.port || 80)}
                onChange={(event) => onChangeWifiPort?.(event.target.value)}
              />
            </FormControl>
            <FormControl>
              <FormLabel fontSize="xs" mb={1}>
                Таймаут, мс
              </FormLabel>
              <Input
                type="number"
                value={Number(wifiSettings?.timeoutMs || 2500)}
                onChange={(event) =>
                  onChangeWifiTimeoutMs?.(event.target.value)
                }
              />
            </FormControl>
          </SimpleGrid>
          <SimpleGrid columns={{ base: 1, md: 2 }} spacing={2}>
            <FormControl>
              <FormLabel fontSize="xs" mb={1}>
                Путь проверки
              </FormLabel>
              <Input
                value={String(wifiSettings?.connectPath || '/status')}
                onChange={(event) =>
                  onChangeWifiConnectPath?.(event.target.value)
                }
              />
            </FormControl>
            <FormControl>
              <FormLabel fontSize="xs" mb={1}>
                Путь отправки
              </FormLabel>
              <Input
                value={String(wifiSettings?.sendPath || '/scenario')}
                onChange={(event) => onChangeWifiSendPath?.(event.target.value)}
              />
            </FormControl>
          </SimpleGrid>
          <Text fontSize="xs" color="slate.600">
            Для Wi-Fi используйте прошивку из `firmware/wemos_wifi_http_json`.
          </Text>
        </Stack>
      )}

      {!isWifiTransport && typeof onChangeBaudRate === 'function' ? (
        <FormControl maxW="260px">
          <FormLabel>Скорость (baud)</FormLabel>
          <Input
            type="number"
            value={baudRate}
            onChange={(event) => onChangeBaudRate(event.target.value)}
          />
        </FormControl>
      ) : null}

      {typeof onChangeLedBrightnessPercent === 'function' ? (
        <FormControl maxW="260px">
          <FormLabel>Яркость LED, %</FormLabel>
          <Input
            type="number"
            min={1}
            max={100}
            value={Number(ledBrightnessPercent || 60)}
            onChange={(event) =>
              onChangeLedBrightnessPercent(event.target.value)
            }
          />
        </FormControl>
      ) : null}

      {ledPinMap && typeof onChangeLedPin === 'function' ? (
        <Stack spacing={2}>
          <Text fontSize="sm" fontWeight="600">
            Профиль контроллера: {boardProfile || 'МК'}
          </Text>
          <SimpleGrid columns={{ base: 1, md: 2 }} spacing={2}>
            {channelLabels.map((channel) => (
              <FormControl key={channel.id}>
                <FormLabel fontSize="xs" mb={1}>
                  {channel.label}
                </FormLabel>
                <Select
                  size="sm"
                  value={ledPinMap[channel.id] || ''}
                  onChange={(event) =>
                    onChangeLedPin(channel.id, event.target.value)
                  }
                >
                  {pinOptions.map((pinName) => (
                    <option key={pinName} value={pinName}>
                      {pinName}
                    </option>
                  ))}
                </Select>
              </FormControl>
            ))}
          </SimpleGrid>
          {typeof onChangeAllowD0 === 'function' ? (
            <Checkbox
              isChecked={Boolean(allowD0)}
              onChange={(event) => onChangeAllowD0(event.target.checked)}
            >
              Разрешить использовать D0 для ленты
            </Checkbox>
          ) : null}
          <Text fontSize="xs" color="orange.600">
            Для вашей схемы по умолчанию используется D1 вместо D0 на 5-м
            канале.
          </Text>
        </Stack>
      ) : null}

      <HStack spacing={2} flexWrap="wrap">
        <Button
          variant="outline"
          isLoading={Boolean(mcu.isTestingLink)}
          onClick={handleTestLink}
        >
          Проверить подключение
        </Button>
        {mcu.isConnected ? (
          <Button
            colorScheme="orange"
            isLoading={mcu.isConnecting}
            onClick={handleDisconnect}
          >
            Отключить костюмы
          </Button>
        ) : (
          <>
            <Button isLoading={mcu.isConnecting} onClick={handleConnect}>
              {isWifiTransport
                ? 'Подключить Wi-Fi узлы'
                : 'Подключить выбранный порт'}
            </Button>
            {!isWifiTransport ? (
              <Button
                variant="outline"
                isLoading={mcu.isConnecting}
                onClick={handleConnectAllUsb}
              >
                Подключить все USB-платы
              </Button>
            ) : null}
          </>
        )}
        <Text fontSize="sm" color={mcu.isConnected ? 'green.600' : 'slate.600'}>
          {mcu.isConnected
            ? `Транспорт: ${mcu.status.transport || '-'}`
            : 'МК не подключен'}
        </Text>
      </HStack>

      {typeof onChangeTestLedColor === 'function' ? (
        <HStack spacing={2} alignItems="flex-end" flexWrap="wrap">
          <FormControl maxW="200px">
            <FormLabel fontSize="xs" mb={1}>
              Цвет теста LED
            </FormLabel>
            <Input
              type="color"
              value={String(testLedColor || '#FF5500')}
              onChange={(event) => onChangeTestLedColor(event.target.value)}
            />
          </FormControl>
          <Button
            variant="outline"
            isDisabled={!mcu.isConnected}
            isLoading={Boolean(mcu.isTestingLed)}
            onClick={handleTestLed}
          >
            Тест LED
          </Button>
        </HStack>
      ) : null}
    </Stack>
  );

  if (compact) {
    return <Box>{content}</Box>;
  }

  return (
    <Card>
      <CardBody>{content}</CardBody>
    </Card>
  );
}

export default McuConnectionPanel;
