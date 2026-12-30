import React, { createContext, useContext, useState } from 'react';

export type AppMode = 'pos' | 'waiter' | 'kds' | null;

interface ModeContextType {
  appMode: AppMode;
  setAppMode: (mode: AppMode) => void;
  resetMode: () => void;
}

const ModeContext = createContext<ModeContextType | undefined>(undefined);

export const ModeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [appMode, setAppModeState] = useState<AppMode>(() => {
    const savedMode = sessionStorage.getItem('appMode');
    return savedMode === 'pos' || savedMode === 'waiter' || savedMode === 'kds' ? savedMode : null;
  });

  const setAppMode = (mode: AppMode) => {
    setAppModeState(mode);
    if (mode) {
      sessionStorage.setItem('appMode', mode);
    } else {
      sessionStorage.removeItem('appMode');
    }
  };

  const resetMode = () => {
    setAppMode(null);
  };

  return (
    <ModeContext.Provider value={{ appMode, setAppMode, resetMode }}>
      {children}
    </ModeContext.Provider>
  );
};

// eslint-disable-next-line react-refresh/only-export-components -- the hook is exported next to its provider
export const useMode = () => {
  const context = useContext(ModeContext);
  if (context === undefined) {
    throw new Error('useMode must be used within a ModeProvider');
  }
  return context;
};