'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useSessionContext } from '@livekit/components-react';
import type { AppConfig } from '@/app-config';
import { SessionView } from '@/components/app/session-view';
import { WelcomeView } from '@/components/app/welcome-view';

const MotionWelcomeView = motion.create(WelcomeView);
const MotionSessionView = motion.create(SessionView);

const VIEW_MOTION_PROPS = {
  variants: {
    visible: {
      opacity: 1,
    },
    hidden: {
      opacity: 0,
    },
  },
  initial: 'hidden',
  animate: 'visible',
  exit: 'hidden',
  transition: {
    duration: 0.5,
    ease: 'linear' as const,
  },
};

interface ViewControllerProps {
  appConfig: AppConfig;
}

export function ViewController({ appConfig }: ViewControllerProps) {
  const { isConnected, start } = useSessionContext();
  const [isActive, setIsActive] = useState(false);
  const manuallyDisconnectedRef = useRef(false);

  // Ativa a sessão quando a conexão é estabelecida ou quando start é chamado
  useEffect(() => {
    if (isConnected) {
      manuallyDisconnectedRef.current = false;
      setIsActive(true);
    }
  }, [isConnected]);

  // Se estiver no Electron Desktop, inicia a conexão automaticamente sem exigir clique manual
  useEffect(() => {
    const isElectron =
      typeof window !== 'undefined' &&
      Boolean((window as unknown as { jarvisDesktop?: unknown }).jarvisDesktop);
    if (isElectron && !isActive && !isConnected && !manuallyDisconnectedRef.current) {
      const timer = setTimeout(() => {
        handleStart();
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [isActive, isConnected]);

  const handleStart = async () => {
    manuallyDisconnectedRef.current = false;
    setIsActive(true);
    await start();
  };

  const handleDisconnect = () => {
    manuallyDisconnectedRef.current = true;
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('jarvis:manual-disconnect'));
    }
    setIsActive(false);
  };

  return (
    <AnimatePresence mode="wait">
      {/* Welcome view */}
      {!isActive && !isConnected && (
        <MotionWelcomeView
          key="welcome"
          {...VIEW_MOTION_PROPS}
          startButtonText={appConfig.startButtonText}
          onStartCall={handleStart}
        />
      )}
      {/* Session view */}
      {(isActive || isConnected) && (
        <MotionSessionView
          key="session-view"
          {...VIEW_MOTION_PROPS}
          appConfig={appConfig}
          onManualDisconnect={handleDisconnect}
        />
      )}
    </AnimatePresence>
  );
}
