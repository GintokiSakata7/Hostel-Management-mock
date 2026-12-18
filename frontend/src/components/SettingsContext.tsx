import { createContext, useContext, useState, useEffect, type ReactNode } from 'react';
import { hasAuthSession } from '../utils/authSession';

export interface AppSettings {
  hostelName?: string;
  adminName?: string;
  hostelPhone?: string;
  hostelEmail?: string;
  effectiveSenderEmail?: string | null;
  hostelAddress?: string;
  upiId?: string;
  upiName?: string;
  monthlyFee?: number;
  securityDeposit?: number;
  lateFinePerDay?: number;
  dueDateDay?: number;
  reminderTime?: string;
  dailyCronEnabled?: boolean;
  feeEffectiveMonth?: string;
  previousMonthlyFee?: number;
  feeSchedule?: string;
}

interface SettingsContextType {
  settings: AppSettings | null;
  refreshSettings: () => Promise<void>;
}

const SettingsContext = createContext<SettingsContextType | undefined>(undefined);

export const useSettings = () => {
  const context = useContext(SettingsContext);
  if (!context) throw new Error('useSettings must be used within SettingsProvider');
  return context;
};

export const SettingsProvider = ({ children }: { children: ReactNode }) => {
  const [settings, setSettings] = useState<AppSettings | null>(null);

  const refreshSettings = async () => {
    try {
      const endpoint = hasAuthSession() ? '/api/settings' : '/api/public/branding';
      const res = await fetch(endpoint);
      if (res.ok) {
        setSettings(await res.json());
      }
    } catch (e) {
      console.error('Failed to fetch settings:', e);
    }
  };

  useEffect(() => {
    refreshSettings();
  }, []);

  return (
    <SettingsContext.Provider value={{ settings, refreshSettings }}>
      {children}
    </SettingsContext.Provider>
  );
};
