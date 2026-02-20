import { useCallback, useState } from 'react';
import { useDisclosure } from '@chakra-ui/react';

function useUnsavedChangesDialog({ isDirty, defaultMessage = '' } = {}) {
  const [pendingAction, setPendingAction] = useState(null);
  const [message, setMessage] = useState(defaultMessage);
  const { isOpen, onOpen, onClose } = useDisclosure();

  const requestConfirmation = useCallback(
    (action, customMessage = defaultMessage) => {
      if (!isDirty) {
        action();
        return;
      }

      setPendingAction(() => action);
      setMessage(customMessage);
      onOpen();
    },
    [defaultMessage, isDirty, onOpen],
  );

  const confirm = useCallback(() => {
    if (pendingAction) {
      pendingAction();
    }
    setPendingAction(null);
    setMessage(defaultMessage);
    onClose();
  }, [defaultMessage, onClose, pendingAction]);

  const cancel = useCallback(() => {
    setPendingAction(null);
    setMessage(defaultMessage);
    onClose();
  }, [defaultMessage, onClose]);

  return {
    isOpen,
    message,
    requestConfirmation,
    confirm,
    cancel,
  };
}

export default useUnsavedChangesDialog;
