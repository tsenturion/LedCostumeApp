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
  title = '',
  compact = false,
}) {
  const toast = useToast();
  const selectedOrConnectedPort =
    (hasPath(mcu.selectedPort) && mcu.selectedPort) ||
    (hasPath(mcu.status.portPath) && mcu.status.portPath) ||
    '';
  const connectedPorts = Array.isArray(mcu.status?.connectedPorts)
    ? mcu.status.connectedPorts
    : [];
  const connectionStateLabel = (() => {
    if (mcu.isConnected && connectedPorts.length > 1) {
      return `Подключено USB-портов: ${connectedPorts.length}`;
    }
    if (hasPath(selectedOrConnectedPort)) {
      return selectedOrConnectedPort;
    }
    return 'Порт не выбран';
  })();

  const handleRefreshPorts = useCallback(async () => {
    const result = await mcu.refreshPorts();
    if (!result?.success) {
      toast({
        title: 'Не удалось получить список портов',
        description: String(result?.error || 'Неизвестная ошибка'),
        status: 'error',
        duration: 2200,
      });
    }
  }, [mcu, toast]);

  const handleConnect = useCallback(async () => {
    const targetPort = selectedOrConnectedPort;

    if (!hasPath(targetPort)) {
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

    toast({
      title: 'Костюмы подключены',
      description: `${targetPort} (${result?.status?.transport || 'transport'})`,
      status: 'success',
      duration: 1500,
    });
  }, [baudRate, mcu, selectedOrConnectedPort, toast]);

  const handleConnectAllUsb = useCallback(async () => {
    const result = await mcu.connect({
      portPath: '__USB_ALL__',
      baudRate,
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
  }, [baudRate, mcu, toast]);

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
        </HStack>
      </FormControl>

      {typeof onChangeBaudRate === 'function' ? (
        <FormControl maxW="260px">
          <FormLabel>Скорость (baud)</FormLabel>
          <Input
            type="number"
            value={baudRate}
            onChange={(event) => onChangeBaudRate(event.target.value)}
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
              Подключить выбранный порт
            </Button>
            <Button
              variant="outline"
              isLoading={mcu.isConnecting}
              onClick={handleConnectAllUsb}
            >
              Подключить все USB-платы
            </Button>
          </>
        )}
        <Text fontSize="sm" color={mcu.isConnected ? 'green.600' : 'slate.600'}>
          {mcu.isConnected
            ? `Транспорт: ${mcu.status.transport || '-'}`
            : 'МК не подключен'}
        </Text>
      </HStack>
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
