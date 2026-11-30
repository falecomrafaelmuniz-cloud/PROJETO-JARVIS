import { ReactNode, useEffect } from 'react';
import { toast as sonnerToast } from 'sonner';
import { useAgent, useSessionContext } from '@livekit/components-react';
import { WarningIcon } from '@phosphor-icons/react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';

interface ToastProps {
  title: ReactNode;
  description: ReactNode;
}

function toastAlert(toast: ToastProps) {
  const { title, description } = toast;

  return sonnerToast.custom(
    (id) => (
      <Alert onClick={() => sonnerToast.dismiss(id)} className="bg-accent w-full md:w-[364px]">
        <WarningIcon weight="bold" />
        <AlertTitle>{title}</AlertTitle>
        {description && <AlertDescription>{description}</AlertDescription>}
      </Alert>
    ),
    { duration: 10_000 }
  );
}

export function useAgentErrors() {
  const agent = useAgent();
  const { isConnected, end } = useSessionContext();

  useEffect(() => {
    if (isConnected && agent.state === 'failed') {
      const reasons = agent.failureReasons;

      toastAlert({
        title: 'Reconectando ao cérebro do Jarvis...',
        description: (
          <>
            {reasons.length > 0 ? (
              <p className="w-full">O agente ainda estava inicializando. Tentando nova conexão automaticamente...</p>
            ) : (
              <p className="w-full">Restabelecendo conexão neural...</p>
            )}
          </>
        ),
      });

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('jarvis:agent-timeout'));
      }
      end();
    }
  }, [agent, isConnected, end]);
}
