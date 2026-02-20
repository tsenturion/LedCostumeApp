import { useCallback, useEffect, useMemo, useState } from 'react';
import { hasPath } from '../../utils';

const EMPTY_STATUS = {
  connected: false,
  portPath: '',
  connectedPorts: [],
  baudRate: 115200,
  connectedAt: null,
  transport: 'serial-powershell',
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
    async ({ portPath, baudRate } = {}) => {
      if (typeof window.electron.mcuConnect !== 'function') {
        return { success: false, error: 'MCU API unavailable' };
      }

      const targetPort =
        (hasPath(portPath) && String(portPath)) ||
        (hasPath(selectedPort) && selectedPort) ||
        (hasPath(status.portPath) && status.portPath) ||
        '';

      if (!hasPath(targetPort)) {
        return { success: false, error: 'Порт не выбран' };
      }

      setIsConnecting(true);
      try {
        const result = await window.electron.mcuConnect(targetPort, baudRate);
        if (result?.success && result?.status) {
          setStatus((prev) => ({ ...prev, ...result.status }));
          if (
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
    [selectedPort, status.portPath],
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
    refreshStatus,
    refreshPorts,
    connect,
    disconnect,
    sendScenario,
  };
}

export default useMcuConnection;
