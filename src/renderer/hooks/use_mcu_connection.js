import { useCallback, useEffect, useMemo, useState } from 'react';
import { hasPath } from '../../utils';

const EMPTY_STATUS = {
  connected: false,
  portPath: '',
  connectedPorts: [],
  connectedTargets: [],
  baudRate: 115200,
  usbDispatchMode: 'sequential',
  connectedAt: null,
  transport: 'serial-powershell',
  wifi: {
    targets: [],
    protocol: 'http',
    port: 80,
    connectPath: '/status',
    sendPath: '/scenario',
    timeoutMs: 2500,
  },
};

const normalizePorts = (ports) => {
  if (!Array.isArray(ports)) {
    return [];
  }

  return ports
    .filter((portEntry) => hasPath(portEntry?.path))
    .map((portEntry) => ({
      path: String(portEntry.path),
      name: hasPath(portEntry?.name)
        ? String(portEntry.name)
        : String(portEntry.path),
    }));
};

function useMcuConnection() {
  const [ports, setPorts] = useState([]);
  const [selectedPort, setSelectedPort] = useState('');
  const [status, setStatus] = useState(EMPTY_STATUS);
  const [isLoadingPorts, setIsLoadingPorts] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isTestingLink, setIsTestingLink] = useState(false);
  const [isTestingLed, setIsTestingLed] = useState(false);
  const [isLaunchingDriver, setIsLaunchingDriver] = useState(false);
  const [isProvisioningWifi, setIsProvisioningWifi] = useState(false);
  const [isDiscoveringWifiTargets, setIsDiscoveringWifiTargets] =
    useState(false);
  const [isGeneratingWifiIno, setIsGeneratingWifiIno] = useState(false);

  const isConnected = useMemo(
    () => Boolean(status.connected),
    [status.connected],
  );

  const refreshStatus = useCallback(async () => {
    if (typeof window.electron.mcuStatus !== 'function') {
      return { success: false, error: 'MCU API unavailable' };
    }

    const result = await window.electron.mcuStatus();
    if (result?.success && result?.status) {
      setStatus((prev) => ({ ...prev, ...result.status }));
      if (hasPath(result.status.portPath)) {
        setSelectedPort((prev) =>
          hasPath(prev) ? prev : String(result.status.portPath),
        );
      }
    }

    return result;
  }, []);

  const refreshPorts = useCallback(async () => {
    if (typeof window.electron.mcuListPorts !== 'function') {
      return { success: false, error: 'MCU API unavailable' };
    }

    setIsLoadingPorts(true);
    try {
      const result = await window.electron.mcuListPorts();
      if (result?.success) {
        const normalized = normalizePorts(result.ports);
        setPorts(normalized);

        if (!hasPath(selectedPort) && normalized.length > 0) {
          setSelectedPort(normalized[0].path);
        }
      }
      return result;
    } finally {
      setIsLoadingPorts(false);
    }
  }, [selectedPort]);

  const connect = useCallback(
    async ({ portPath, baudRate, transport, wifi, usbDispatchMode } = {}) => {
      if (typeof window.electron.mcuConnect !== 'function') {
        return { success: false, error: 'MCU API unavailable' };
      }

      const selectedTransport = hasPath(transport)
        ? String(transport)
        : String(status.transport || 'serial-powershell');
      const isWifiTransport = selectedTransport === 'wifi-http';
      const targetPort = isWifiTransport
        ? ''
        : (hasPath(portPath) && String(portPath)) ||
          (hasPath(selectedPort) && selectedPort) ||
          (hasPath(status.portPath) && status.portPath) ||
          '';

      if (!isWifiTransport && !hasPath(targetPort)) {
        return { success: false, error: 'Порт не выбран' };
      }

      setIsConnecting(true);
      try {
        const result = await window.electron.mcuConnect({
          portPath: targetPort,
          baudRate,
          transport: selectedTransport,
          wifi,
          usbDispatchMode,
        });
        if (result?.success && result?.status) {
          setStatus((prev) => ({ ...prev, ...result.status }));
          if (selectedTransport === 'wifi-http') {
            setSelectedPort('');
          } else if (
            targetPort === '__USB_ALL__' &&
            Array.isArray(result.status.connectedPorts) &&
            result.status.connectedPorts.length > 0
          ) {
            setSelectedPort(String(result.status.connectedPorts[0]));
          } else {
            setSelectedPort(targetPort);
          }
        }
        return result;
      } finally {
        setIsConnecting(false);
      }
    },
    [selectedPort, status.portPath, status.transport],
  );

  const disconnect = useCallback(async () => {
    if (typeof window.electron.mcuDisconnect !== 'function') {
      return { success: false, error: 'MCU API unavailable' };
    }

    setIsConnecting(true);
    try {
      const result = await window.electron.mcuDisconnect();
      if (result?.success && result?.status) {
        setStatus((prev) => ({ ...prev, ...result.status }));
      }
      return result;
    } finally {
      setIsConnecting(false);
    }
  }, []);

  const stopScenario = useCallback(async () => {
    if (typeof window.electron.mcuStopScenario !== 'function') {
      return { success: false, error: 'MCU API unavailable' };
    }

    try {
      const result = await window.electron.mcuStopScenario();
      if (result?.status) {
        setStatus((prev) => ({ ...prev, ...result.status }));
      }
      return result;
    } finally {
      setIsSending(false);
    }
  }, []);

  const sendScenario = useCallback(
    async ({ scenarioData, mode, deviceConfig } = {}) => {
      if (typeof window.electron.mcuSendScenario !== 'function') {
        return { success: false, error: 'MCU API unavailable' };
      }

      if (!Array.isArray(scenarioData)) {
        return { success: false, error: 'Сценарий должен быть массивом' };
      }

      setIsSending(true);
      try {
        const result = await window.electron.mcuSendScenario(
          scenarioData,
          mode,
          deviceConfig,
        );
        if (result?.success && result?.status) {
          setStatus((prev) => ({ ...prev, ...result.status }));
        }
        return result;
      } finally {
        setIsSending(false);
      }
    },
    [],
  );

  const testLink = useCallback(
    async ({ portPath, baudRate, transport, wifi, usbDispatchMode } = {}) => {
      if (typeof window.electron.mcuTestLink !== 'function') {
        return { success: false, error: 'MCU API unavailable' };
      }

      const selectedTransport = hasPath(transport)
        ? String(transport)
        : String(status.transport || 'serial-powershell');
      const isWifiTransport = selectedTransport === 'wifi-http';
      const targetPort = isWifiTransport
        ? ''
        : (hasPath(portPath) && String(portPath)) ||
          (hasPath(selectedPort) && selectedPort) ||
          (hasPath(status.portPath) && status.portPath) ||
          '';
      if (!isWifiTransport && !hasPath(targetPort)) {
        return { success: false, error: 'Порт не выбран' };
      }

      setIsTestingLink(true);
      try {
        return await window.electron.mcuTestLink({
          portPath: targetPort,
          baudRate,
          transport: selectedTransport,
          wifi,
          usbDispatchMode,
        });
      } finally {
        setIsTestingLink(false);
      }
    },
    [selectedPort, status.portPath, status.transport],
  );

  const testLed = useCallback(async ({ color, deviceConfig } = {}) => {
    if (typeof window.electron.mcuTestLed !== 'function') {
      return { success: false, error: 'MCU API unavailable' };
    }

    setIsTestingLed(true);
    try {
      return await window.electron.mcuTestLed({
        color,
        deviceConfig,
      });
    } finally {
      setIsTestingLed(false);
    }
  }, []);

  const launchDriver = useCallback(async () => {
    if (typeof window.electron.mcuLaunchCh340Driver !== 'function') {
      return { success: false, error: 'MCU API unavailable' };
    }

    setIsLaunchingDriver(true);
    try {
      const result = await window.electron.mcuLaunchCh340Driver();
      if (result?.success) {
        await refreshPorts();
      }
      return result;
    } finally {
      setIsLaunchingDriver(false);
    }
  }, [refreshPorts]);

  const provisionWifi = useCallback(async (payload = {}) => {
    if (typeof window.electron.mcuProvisionWifi !== 'function') {
      return { success: false, error: 'MCU API unavailable' };
    }

    setIsProvisioningWifi(true);
    try {
      return await window.electron.mcuProvisionWifi(payload);
    } finally {
      setIsProvisioningWifi(false);
    }
  }, []);

  const clearProvisioning = useCallback(async (payload = {}) => {
    if (typeof window.electron.mcuProvisionClear !== 'function') {
      return { success: false, error: 'MCU API unavailable' };
    }

    setIsProvisioningWifi(true);
    try {
      return await window.electron.mcuProvisionClear(payload);
    } finally {
      setIsProvisioningWifi(false);
    }
  }, []);

  const generateWifiIno = useCallback(async (payload = {}) => {
    if (typeof window.electron.mcuGenerateWifiIno !== 'function') {
      return { success: false, error: 'MCU API unavailable' };
    }

    setIsGeneratingWifiIno(true);
    try {
      return await window.electron.mcuGenerateWifiIno(payload);
    } finally {
      setIsGeneratingWifiIno(false);
    }
  }, []);

  const discoverWifiTargets = useCallback(async (payload = {}) => {
    if (typeof window.electron.mcuDiscoverWifiTargets !== 'function') {
      return { success: false, error: 'MCU API unavailable' };
    }

    setIsDiscoveringWifiTargets(true);
    let timeoutId = null;
    try {
      const discoveryPromise = window.electron.mcuDiscoverWifiTargets(payload);
      const timeoutPromise = new Promise((resolve) => {
        timeoutId = setTimeout(() => {
          resolve({
            success: false,
            error:
              'Таймаут автообнаружения Wi-Fi узлов. Попробуйте повторить поиск.',
          });
        }, 20000);
      });

      return await Promise.race([discoveryPromise, timeoutPromise]);
    } catch (error) {
      return {
        success: false,
        error: String(error?.message || error || 'Ошибка автообнаружения'),
      };
    } finally {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
      setIsDiscoveringWifiTargets(false);
    }
  }, []);

  useEffect(() => {
    refreshStatus();
    refreshPorts();
  }, [refreshPorts, refreshStatus]);

  return {
    ports,
    selectedPort,
    setSelectedPort,
    status,
    isConnected,
    isLoadingPorts,
    isConnecting,
    isSending,
    isTestingLink,
    isTestingLed,
    isLaunchingDriver,
    isProvisioningWifi,
    isDiscoveringWifiTargets,
    isGeneratingWifiIno,
    refreshStatus,
    refreshPorts,
    connect,
    disconnect,
    stopScenario,
    sendScenario,
    testLink,
    testLed,
    launchDriver,
    provisionWifi,
    clearProvisioning,
    discoverWifiTargets,
    generateWifiIno,
  };
}

export default useMcuConnection;
