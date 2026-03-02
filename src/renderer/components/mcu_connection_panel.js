import React, { useCallback, useEffect, useRef, useState } from 'react';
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

const WIFI_DISCOVERY_TIMEOUT_SECONDS = 20;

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
  ledBrightnessPercent = 35,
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
  const [wifiUiMode, setWifiUiMode] = useState('runtime');
  const [provisionTargets, setProvisionTargets] = useState('192.168.4.1');
  const [provisionSsid, setProvisionSsid] = useState('');
  const [provisionPassword, setProvisionPassword] = useState('');
  const [provisionDeviceId, setProvisionDeviceId] = useState('');
  const [restartAfterProvision, setRestartAfterProvision] = useState(true);
  const [didAutoDiscoverWifi, setDidAutoDiscoverWifi] = useState(false);
  const [isAutoDiscoveringWifi, setIsAutoDiscoveringWifi] = useState(false);
  const [isManualDiscoveringWifi, setIsManualDiscoveringWifi] = useState(false);
  const [manualDiscoverySecondsLeft, setManualDiscoverySecondsLeft] =
    useState(0);
  const [wifiDiscoveryState, setWifiDiscoveryState] = useState({
    status: 'idle',
    targets: [],
    scannedHosts: 0,
    error: '',
    updatedAt: '',
  });
  const discoverInFlightRef = useRef(false);
  const isProvisioningMode =
    isWifiTransport && String(wifiUiMode) === 'provisioning';
  const displayedProtocolMode = isWifiTransport
    ? 'json-frames-v1'
    : protocolMode;
  const isWifiDiscoveryBusy =
    isManualDiscoveringWifi ||
    isAutoDiscoveringWifi ||
    Boolean(mcu?.isDiscoveringWifiTargets);
  const discoveryBadgeByStatus = {
    idle: { colorScheme: 'gray', label: 'Не запускался' },
    searching: { colorScheme: 'blue', label: 'Идет поиск' },
    found: { colorScheme: 'green', label: 'Найдено' },
    'not-found': { colorScheme: 'orange', label: 'Не найдено' },
    error: { colorScheme: 'red', label: 'Ошибка' },
  };
  const discoveryBadge =
    discoveryBadgeByStatus[wifiDiscoveryState.status] ||
    discoveryBadgeByStatus.idle;
  const discoveryUpdatedAt = hasPath(wifiDiscoveryState.updatedAt)
    ? new Date(wifiDiscoveryState.updatedAt).toLocaleTimeString('ru-RU')
    : '';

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
      description: [
        Array.isArray(result.sentPorts) && result.sentPorts.length > 0
          ? `Порты: ${result.sentPorts.join(', ')}`
          : result.portPath || 'Команда отправлена',
        hasPath(result?.warning) ? String(result.warning) : '',
      ]
        .filter((entry) => hasPath(entry))
        .join('\n'),
      status: 'success',
      duration: hasPath(result?.warning) ? 4200 : 2000,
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

  const handleProvisionWifi = useCallback(async () => {
    if (!mcu?.provisionWifi) {
      toast({
        title: 'MCU API недоступен',
        status: 'error',
        duration: 2200,
      });
      return;
    }

    if (!hasPath(provisionTargets)) {
      toast({
        title: 'Не заданы цели первичной настройки',
        description: 'Укажите IP/host плат (обычно 192.168.4.1)',
        status: 'warning',
        duration: 2400,
      });
      return;
    }

    if (!hasPath(provisionSsid)) {
      toast({
        title: 'Не задан SSID',
        description: 'Введите имя рабочей Wi-Fi сети',
        status: 'warning',
        duration: 2200,
      });
      return;
    }

    const result = await mcu.provisionWifi({
      targets: provisionTargets,
      runtimeTargets: String(wifiSettings?.targets || ''),
      protocol: String(wifiSettings?.protocol || 'http'),
      port: Number(wifiSettings?.port || 80),
      timeoutMs: Number(wifiSettings?.timeoutMs || 2500),
      ssid: provisionSsid,
      password: provisionPassword,
      deviceId: provisionDeviceId,
      restartAfterSave: restartAfterProvision,
    });

    if (!result?.success) {
      const fallbackFailedTargetError =
        Array.isArray(result?.failedTargets) && result.failedTargets.length > 0
          ? String(result.failedTargets[0]?.error || '')
          : '';
      toast({
        title: 'Первичная настройка не выполнена',
        description: String(
          result?.error || fallbackFailedTargetError || 'Неизвестная ошибка',
        ),
        status: 'error',
        duration: 3200,
      });
      return;
    }

    const successCount = Array.isArray(result.successfulTargets)
      ? result.successfulTargets.length
      : 0;
    const failedCount = Array.isArray(result.failedTargets)
      ? result.failedTargets.length
      : 0;
    const runtimeTargets = Array.isArray(result.runtimeTargets)
      ? result.runtimeTargets
          .map((entry) => String(entry || '').trim())
          .filter((entry) => hasPath(entry))
      : [];
    if (
      runtimeTargets.length > 0 &&
      typeof onChangeWifiTargets === 'function'
    ) {
      onChangeWifiTargets(runtimeTargets.join(', '));
    }
    toast({
      title: 'Первичная настройка завершена',
      description:
        runtimeTargets.length > 0
          ? `Успешно: ${successCount}, с ошибками: ${failedCount}. Узлы подставлены автоматически (${runtimeTargets.length}).`
          : `Успешно: ${successCount}, с ошибками: ${failedCount}`,
      status: failedCount > 0 ? 'warning' : 'success',
      duration: 3000,
    });
  }, [
    mcu,
    onChangeWifiTargets,
    provisionDeviceId,
    provisionPassword,
    provisionSsid,
    provisionTargets,
    restartAfterProvision,
    toast,
    wifiSettings?.port,
    wifiSettings?.protocol,
    wifiSettings?.targets,
    wifiSettings?.timeoutMs,
  ]);

  const handleDiscoverWifiTargets = useCallback(
    async (isAutoMode = false) => {
      if (!mcu?.discoverWifiTargets) {
        setWifiDiscoveryState({
          status: 'error',
          targets: [],
          scannedHosts: 0,
          error: 'MCU API недоступен',
          updatedAt: new Date().toISOString(),
        });
        if (!isAutoMode) {
          toast({
            title: 'MCU API недоступен',
            status: 'error',
            duration: 2200,
          });
        }
        return null;
      }

      if (discoverInFlightRef.current || mcu?.isDiscoveringWifiTargets) {
        if (!isAutoMode) {
          toast({
            title: 'Поиск уже выполняется',
            status: 'info',
            duration: 1800,
          });
        }
        return null;
      }

      discoverInFlightRef.current = true;
      setWifiDiscoveryState((prevState) => ({
        ...prevState,
        status: 'searching',
        error: '',
        updatedAt: new Date().toISOString(),
      }));
      if (!isAutoMode) {
        setManualDiscoverySecondsLeft(WIFI_DISCOVERY_TIMEOUT_SECONDS);
        setIsManualDiscoveringWifi(true);
      } else {
        setIsAutoDiscoveringWifi(true);
      }

      let result = null;
      try {
        result = await mcu.discoverWifiTargets({
          targets: String(wifiSettings?.targets || ''),
          protocol: String(wifiSettings?.protocol || 'http'),
          port: Number(wifiSettings?.port || 80),
          connectPath: String(wifiSettings?.connectPath || '/status'),
          timeoutMs: 220,
          maxHosts: 512,
          concurrency: 48,
        });
      } catch (error) {
        result = {
          success: false,
          error: String(error?.message || error || 'Ошибка автообнаружения'),
        };
      } finally {
        discoverInFlightRef.current = false;
        if (!isAutoMode) {
          setIsManualDiscoveringWifi(false);
        } else {
          setIsAutoDiscoveringWifi(false);
        }
      }

      const discoveredTargets = Array.isArray(result?.targets)
        ? result.targets
            .map((entry) => String(entry || '').trim())
            .filter((entry) => hasPath(entry))
        : [];
      const scannedHosts = Number(result?.scannedHosts || 0);
      if (result?.success && discoveredTargets.length > 0) {
        setWifiDiscoveryState({
          status: 'found',
          targets: discoveredTargets,
          scannedHosts,
          error: '',
          updatedAt: new Date().toISOString(),
        });
        if (typeof onChangeWifiTargets === 'function') {
          onChangeWifiTargets(discoveredTargets.join(', '));
        }
        if (!isAutoMode) {
          toast({
            title: 'Wi-Fi узлы обнаружены',
            description: `Найдено устройств: ${discoveredTargets.length}`,
            status: 'success',
            duration: 2400,
          });
        }
        return result;
      }

      setWifiDiscoveryState({
        status: result?.error ? 'error' : 'not-found',
        targets: [],
        scannedHosts,
        error: hasPath(result?.error) ? String(result.error) : '',
        updatedAt: new Date().toISOString(),
      });
      if (!isAutoMode) {
        toast({
          title: 'Wi-Fi узлы не найдены',
          description:
            'Автообнаружение не нашло доступных плат в локальной сети',
          status: 'warning',
          duration: 2600,
        });
      }
      return result;
    },
    [
      mcu,
      onChangeWifiTargets,
      toast,
      wifiSettings?.connectPath,
      wifiSettings?.port,
      wifiSettings?.protocol,
      wifiSettings?.targets,
    ],
  );

  useEffect(() => {
    if (!isWifiTransport || isProvisioningMode) {
      setDidAutoDiscoverWifi(false);
      setIsAutoDiscoveringWifi(false);
      setIsManualDiscoveringWifi(false);
      discoverInFlightRef.current = false;
      return;
    }

    if (
      didAutoDiscoverWifi ||
      hasPath(wifiSettings?.targets) ||
      discoverInFlightRef.current ||
      mcu?.isDiscoveringWifiTargets
    ) {
      return;
    }

    setDidAutoDiscoverWifi(true);
    handleDiscoverWifiTargets(true).catch(() => null);
  }, [
    didAutoDiscoverWifi,
    handleDiscoverWifiTargets,
    isProvisioningMode,
    isWifiTransport,
    mcu?.isDiscoveringWifiTargets,
    wifiSettings?.targets,
  ]);

  useEffect(() => {
    if (!isManualDiscoveringWifi) {
      setManualDiscoverySecondsLeft(0);
      return undefined;
    }

    const startedAt = Date.now();
    const timerId = setInterval(() => {
      const elapsedSeconds = Math.floor((Date.now() - startedAt) / 1000);
      const nextSecondsLeft = Math.max(
        0,
        WIFI_DISCOVERY_TIMEOUT_SECONDS - elapsedSeconds,
      );
      setManualDiscoverySecondsLeft(nextSecondsLeft);
      if (nextSecondsLeft <= 0) {
        clearInterval(timerId);
      }
    }, 250);

    return () => {
      clearInterval(timerId);
    };
  }, [isManualDiscoveringWifi]);

  const handleClearProvisioning = useCallback(async () => {
    if (!mcu?.clearProvisioning) {
      toast({
        title: 'MCU API недоступен',
        status: 'error',
        duration: 2200,
      });
      return;
    }

    if (!hasPath(provisionTargets)) {
      toast({
        title: 'Не заданы цели первичной настройки',
        description: 'Укажите IP/host плат (обычно 192.168.4.1)',
        status: 'warning',
        duration: 2400,
      });
      return;
    }

    const result = await mcu.clearProvisioning({
      targets: provisionTargets,
      runtimeTargets: String(wifiSettings?.targets || ''),
      protocol: String(wifiSettings?.protocol || 'http'),
      port: Number(wifiSettings?.port || 80),
      timeoutMs: Number(wifiSettings?.timeoutMs || 2500),
    });

    if (!result?.success) {
      const fallbackFailedTargetError =
        Array.isArray(result?.failedTargets) && result.failedTargets.length > 0
          ? String(result.failedTargets[0]?.error || '')
          : '';
      toast({
        title: 'Очистка первичной настройки не выполнена',
        description: String(
          result?.error || fallbackFailedTargetError || 'Неизвестная ошибка',
        ),
        status: 'error',
        duration: 3000,
      });
      return;
    }

    const successCount = Array.isArray(result.successfulTargets)
      ? result.successfulTargets.length
      : 0;
    toast({
      title: 'Первичная настройка очищена',
      description: `Плат обработано: ${successCount}`,
      status: 'success',
      duration: 2600,
    });
  }, [
    mcu,
    provisionTargets,
    toast,
    wifiSettings?.port,
    wifiSettings?.protocol,
    wifiSettings?.targets,
    wifiSettings?.timeoutMs,
  ]);

  const handleGenerateWifiIno = useCallback(async () => {
    if (!mcu?.generateWifiIno) {
      toast({
        title: 'MCU API недоступен',
        status: 'error',
        duration: 2200,
      });
      return;
    }

    const result = await mcu.generateWifiIno({
      ssid: provisionSsid,
      password: provisionPassword,
      deviceId: provisionDeviceId,
    });

    if (!result?.success) {
      toast({
        title: 'Генерация INO не выполнена',
        description: String(result?.error || 'Неизвестная ошибка'),
        status: 'error',
        duration: 2800,
      });
      return;
    }

    toast({
      title: 'INO сгенерирован',
      description: String(result?.filePath || ''),
      status: 'success',
      duration: 3400,
    });
  }, [mcu, provisionDeviceId, provisionPassword, provisionSsid, toast]);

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
          <FormLabel>
            {isWifiTransport
              ? 'Протокол передачи (Wi-Fi)'
              : 'Протокол передачи (USB)'}
          </FormLabel>
          <Select
            value={displayedProtocolMode}
            onChange={(event) => onChangeProtocolMode(event.target.value)}
          >
            <option value="json-frames-v1">
              {isWifiTransport
                ? 'Wi-Fi JSON (HTTP, прошивка wemos_wifi_http_json)'
                : 'JSON-кадры (прошивка JSON)'}
            </option>
            {!isWifiTransport ? (
              <option value="rgb-frames-v1">
                RAW RGB-кадры (прошивка RGB)
              </option>
            ) : null}
          </Select>
          {isWifiTransport ? (
            <Text fontSize="xs" color="slate.600" mt={1}>
              Для Wi-Fi доступен только JSON-протокол. Используйте прошивку
              `firmware/wemos_wifi_http_json`.
            </Text>
          ) : null}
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
          <FormControl maxW="320px">
            <FormLabel>Режим Wi-Fi</FormLabel>
            <Select
              value={wifiUiMode}
              onChange={(event) => setWifiUiMode(event.target.value)}
            >
              <option value="runtime">Рабочий режим</option>
              <option value="provisioning">Первичная настройка Wi-Fi</option>
            </Select>
          </FormControl>

          {!isProvisioningMode ? (
            <>
              <FormControl>
                <FormLabel>Wi-Fi узлы (IP/host)</FormLabel>
                <Textarea
                  value={String(wifiSettings?.targets || '')}
                  onChange={(event) =>
                    onChangeWifiTargets?.(event.target.value)
                  }
                  minH="84px"
                  placeholder="192.168.1.101, 192.168.1.102&#10;192.168.1.103"
                />
                <HStack justifyContent="space-between" mt={2}>
                  <Text fontSize="xs" color="slate.600">
                    Поле заполняется автоматически при первом переходе в Wi-Fi
                    режим.
                  </Text>
                  <Button
                    size="sm"
                    variant="outline"
                    isLoading={isManualDiscoveringWifi}
                    isDisabled={isWifiDiscoveryBusy}
                    onClick={() => handleDiscoverWifiTargets(false)}
                  >
                    {isManualDiscoveringWifi
                      ? `Автозаполнить (${manualDiscoverySecondsLeft}с)`
                      : 'Автозаполнить'}
                  </Button>
                </HStack>
                {isAutoDiscoveringWifi ||
                (Boolean(mcu.isDiscoveringWifiTargets) &&
                  !isManualDiscoveringWifi) ? (
                  <Text fontSize="xs" color="slate.500" mt={1}>
                    Идет автообнаружение Wi-Fi узлов...
                  </Text>
                ) : null}
                <Box
                  mt={2}
                  borderWidth="1px"
                  borderColor="slate.200"
                  borderRadius="md"
                  p={2}
                  bg="slate.50"
                >
                  <Stack spacing={1}>
                    <HStack justifyContent="space-between">
                      <Text fontSize="xs" fontWeight="600">
                        Результат автообнаружения
                      </Text>
                      <Badge colorScheme={discoveryBadge.colorScheme}>
                        {discoveryBadge.label}
                      </Badge>
                    </HStack>
                    {discoveryUpdatedAt ? (
                      <Text fontSize="xs" color="slate.500">
                        Обновлено: {discoveryUpdatedAt}
                      </Text>
                    ) : null}
                    {wifiDiscoveryState.status === 'searching' ? (
                      <Text fontSize="xs" color="slate.600">
                        Выполняется поиск устройств в локальной сети...
                      </Text>
                    ) : null}
                    {wifiDiscoveryState.status === 'found' ? (
                      <Text fontSize="xs" color="green.700">
                        Найдено IP: {wifiDiscoveryState.targets.join(', ')}
                      </Text>
                    ) : null}
                    {wifiDiscoveryState.status === 'not-found' ? (
                      <Text fontSize="xs" color="orange.700">
                        Устройства не найдены
                        {wifiDiscoveryState.scannedHosts > 0
                          ? ` (проверено хостов: ${wifiDiscoveryState.scannedHosts})`
                          : ''}
                        .
                      </Text>
                    ) : null}
                    {wifiDiscoveryState.status === 'error' ? (
                      <Text fontSize="xs" color="red.700">
                        {wifiDiscoveryState.error || 'Ошибка автообнаружения'}
                      </Text>
                    ) : null}
                    {wifiDiscoveryState.status === 'idle' ? (
                      <Text fontSize="xs" color="slate.600">
                        Поиск еще не запускался
                      </Text>
                    ) : null}
                  </Stack>
                </Box>
              </FormControl>
              <SimpleGrid columns={{ base: 1, md: 3 }} spacing={2}>
                <FormControl>
                  <FormLabel fontSize="xs" mb={1}>
                    Протокол
                  </FormLabel>
                  <Select
                    value={String(wifiSettings?.protocol || 'http')}
                    onChange={(event) =>
                      onChangeWifiProtocol?.(event.target.value)
                    }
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
                    onChange={(event) =>
                      onChangeWifiSendPath?.(event.target.value)
                    }
                  />
                </FormControl>
              </SimpleGrid>
              <Text fontSize="xs" color="slate.600">
                Для Wi-Fi используйте прошивку из
                `firmware/wemos_wifi_http_json`.
              </Text>
            </>
          ) : (
            <Stack spacing={2}>
              <FormControl>
                <FormLabel>Цели первичной настройки (IP/host)</FormLabel>
                <Textarea
                  value={provisionTargets}
                  onChange={(event) => setProvisionTargets(event.target.value)}
                  minH="70px"
                  placeholder="192.168.4.1"
                />
              </FormControl>
              <SimpleGrid columns={{ base: 1, md: 2 }} spacing={2}>
                <FormControl>
                  <FormLabel>SSID рабочей сети</FormLabel>
                  <Input
                    value={provisionSsid}
                    onChange={(event) => setProvisionSsid(event.target.value)}
                    placeholder="MyWifi24G"
                  />
                </FormControl>
                <FormControl>
                  <FormLabel>Пароль рабочей сети</FormLabel>
                  <Input
                    type="password"
                    value={provisionPassword}
                    onChange={(event) =>
                      setProvisionPassword(event.target.value)
                    }
                    placeholder="password"
                  />
                </FormControl>
              </SimpleGrid>
              <FormControl maxW="320px">
                <FormLabel>Device ID (опционально)</FormLabel>
                <Input
                  value={provisionDeviceId}
                  onChange={(event) => setProvisionDeviceId(event.target.value)}
                  placeholder="wemos-led-01"
                />
              </FormControl>
              <Checkbox
                isChecked={restartAfterProvision}
                onChange={(event) =>
                  setRestartAfterProvision(event.target.checked)
                }
              >
                Перезапустить плату после сохранения настроек
              </Checkbox>
              <HStack spacing={2} flexWrap="wrap">
                <Button
                  colorScheme="blue"
                  isLoading={Boolean(mcu.isProvisioningWifi)}
                  onClick={handleProvisionWifi}
                >
                  Применить настройки
                </Button>
                <Button
                  variant="outline"
                  isLoading={Boolean(mcu.isProvisioningWifi)}
                  onClick={handleClearProvisioning}
                >
                  Очистить настройки
                </Button>
              </HStack>

              <Text fontSize="xs" color="slate.600">
                По умолчанию плата в AP-режиме первичной настройки обычно
                доступна по `192.168.4.1`.
              </Text>

              <Box
                borderWidth="1px"
                borderColor="slate.200"
                borderRadius="md"
                p={2}
              >
                <Stack spacing={2}>
                  <Text fontSize="sm" fontWeight="600">
                    Генерация INO (первичная прошивка)
                  </Text>
                  <Text fontSize="xs" color="slate.600">
                    Используются значения из полей выше: `SSID рабочей сети`,
                    `Пароль рабочей сети`, `Device ID`.
                  </Text>
                  <Button
                    variant="outline"
                    isLoading={Boolean(mcu.isGeneratingWifiIno)}
                    onClick={handleGenerateWifiIno}
                  >
                    Сгенерировать INO
                  </Button>
                </Stack>
              </Box>
            </Stack>
          )}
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

      {!isProvisioningMode ? (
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
          <Text
            fontSize="sm"
            color={mcu.isConnected ? 'green.600' : 'slate.600'}
          >
            {mcu.isConnected
              ? `Транспорт: ${mcu.status.transport || '-'}`
              : 'МК не подключен'}
          </Text>
        </HStack>
      ) : null}

      {typeof onChangeTestLedColor === 'function' && !isProvisioningMode ? (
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
