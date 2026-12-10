import React, { useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  Building2,
  CalendarClock,
  CalendarDays,
  ClipboardCheck,
  FileBarChart2,
  FileText,
  KanbanSquare,
  LogOut,
  MapPinned,
  Menu,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Settings2,
  ShieldCheck,
  User,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { StorageService } from '../services/storageService';
import { ModulePermissionId, UserSessionProfile } from '../types';
import { EduRadarLogo } from './EduRadarLogo';

export type ActiveTab = ModulePermissionId;

const NAV_ITEMS_META: {
  id: ActiveTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'attendance', label: 'Chamada Rápida', icon: ClipboardCheck },
  { id: 'alerts', label: 'Semáforo LDB', icon: AlertTriangle },
  { id: 'kanban', label: 'Busca Ativa CRM', icon: KanbanSquare },
  { id: 'dashboards', label: 'Gestão & Rede', icon: BarChart3 },
  { id: 'monthly_report', label: 'Relatório da Direção (PDF)', icon: FileBarChart2 },
  { id: 'external_notifications', label: 'WhatsApp Web', icon: MessageSquare },
  { id: 'predictive', label: 'IA Preditiva & Rotas', icon: MapPinned },
  { id: 'ficai', label: 'FICAI Oficial', icon: FileText },
  { id: 'operators_admin', label: 'Administração', icon: Settings2 },
];

export function getActiveTabLabel(tab: ActiveTab): string {
  return NAV_ITEMS_META.find((item) => item.id === tab)?.label || 'Painel Operacional';
}

interface HeaderProps {
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;
  isOffline: boolean;
  offlineQueueCount: number;
  onOpenBusinessModel: () => void;
  onOpenLicenseRenewal?: () => void;
  unreadNotificationsCount: number;
  onOpenNotifications: () => void;
  session: UserSessionProfile;
  onLogout: () => void;
  isCalendarShortcutActive?: boolean;
  onOpenSchoolCalendar?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  setActiveTab,
  isOffline,
  offlineQueueCount,
  onOpenBusinessModel,
  onOpenLicenseRenewal,
  unreadNotificationsCount,
  onOpenNotifications,
  session,
  onLogout,
  isCalendarShortcutActive = false,
  onOpenSchoolCalendar,
}) => {
  const [collapsed, setCollapsed] = useState<boolean>(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState<boolean>(false);

  const toggleOffline = () => {
    StorageService.setOfflineMode(!isOffline);
  };

  const navItems = NAV_ITEMS_META.filter(
    (item) =>
      session.allowedModules.includes(item.id) &&
      (item.id !== 'external_notifications' || session.role === 'admin')
  );
  const canGenerateFicai = session.allowedModules.includes('ficai');

  const handleSelectTab = (tab: ActiveTab) => {
    setActiveTab(tab);
    setMobileDrawerOpen(false);
  };

  const renderSidebarBody = (isCompact: boolean, onCloseMobile?: () => void) => (
    <div className="flex flex-col h-full bg-white text-slate-900">
      {/* Brand & Collapse Header */}
      <div
        className={`h-14 border-b border-slate-200 flex items-center shrink-0 ${
          isCompact ? 'justify-center px-2' : 'justify-between px-3.5 gap-2'
        }`}
      >
        {!isCompact && (
          <EduRadarLogo
            size="sm"
            subtitle={session.role === 'admin' ? 'Administrador' : 'Operador'}
          />
        )}
        {isCompact && <EduRadarLogo size="sm" showWordmark={false} subtitle={undefined} />}

        {onCloseMobile ? (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Fechar menu lateral"
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            title={isCompact ? 'Expandir barra lateral' : 'Recolher barra lateral'}
            aria-label={isCompact ? 'Expandir barra lateral' : 'Recolher barra lateral'}
            className={`p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors ${
              isCompact ? 'hidden' : 'inline-flex'
            }`}
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        )}
      </div>

      {isCompact && !onCloseMobile && (
        <div className="px-2 py-2 border-b border-slate-100 flex justify-center">
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            title="Expandir barra lateral"
            aria-label="Expandir barra lateral"
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Active School Context */}
      {!isCompact && session.schoolName && (
        <div className="px-3.5 py-2.5 border-b border-slate-100 bg-slate-50/70">
          <div className="text-xs font-semibold text-slate-800 truncate" title={session.schoolName}>
            {session.schoolName}
          </div>
          <div className="text-[11px] text-slate-500 font-mono truncate mt-0.5">
            {session.role === 'admin'
              ? `${session.adminCode || 'ADM'} · Gestão Escolar`
              : session.roleTitle}
          </div>
        </div>
      )}

      {/* Primary Vertical Operations Navigation */}
      <nav
        aria-label="Operações da plataforma"
        className="flex-1 overflow-y-auto px-2.5 py-3 space-y-1"
      >
        {!isCompact && (
          <div className="px-2 pb-1 text-[11px] font-semibold text-slate-400">
            Operações
          </div>
        )}
        {navItems.map((item) => {
          const Icon = item.icon;
          const isAdminItem = item.id === 'operators_admin';
          const isActive =
            activeTab === item.id && !(isAdminItem && isCalendarShortcutActive);
          return (
            <React.Fragment key={item.id}>
              {isAdminItem && session.role === 'admin' && onOpenSchoolCalendar && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenSchoolCalendar();
                    setMobileDrawerOpen(false);
                  }}
                  title="Calendário Escolar"
                  className={`w-full min-h-[40px] flex items-center rounded-lg text-xs transition-colors cursor-pointer ${
                    isCompact ? 'justify-center px-2 py-2' : 'gap-2.5 px-3 py-2 text-left'
                  } ${
                    isCalendarShortcutActive
                      ? 'bg-slate-900 text-white font-semibold'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100 font-medium'
                  }`}
                >
                  <CalendarDays
                    className={`w-4 h-4 shrink-0 ${
                      isCalendarShortcutActive ? 'text-emerald-400' : 'text-slate-500'
                    }`}
                  />
                  {!isCompact && (
                    <span className="truncate whitespace-nowrap">Calendário Escolar</span>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => handleSelectTab(item.id)}
                title={item.label}
                className={`w-full min-h-[40px] flex items-center rounded-lg text-xs transition-colors cursor-pointer ${
                  isCompact ? 'justify-center px-2 py-2' : 'gap-2.5 px-3 py-2 text-left'
                } ${
                  isActive
                    ? 'bg-slate-900 text-white font-semibold'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100 font-medium'
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    isActive ? 'text-emerald-400' : 'text-slate-500'
                  }`}
                />
                {!isCompact && <span className="truncate whitespace-nowrap">{item.label}</span>}
              </button>
            </React.Fragment>
          );
        })}
      </nav>

      {/* Operational Utility Controls */}
      <div className="px-2.5 py-3 border-t border-slate-200 space-y-1.5 shrink-0">
        {canGenerateFicai && (
          <button
            type="button"
            onClick={() => handleSelectTab('ficai')}
            title="Gerar FICAI"
            className={`w-full min-h-[38px] flex items-center rounded-lg text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 transition-colors cursor-pointer ${
              isCompact ? 'justify-center px-2 py-2' : 'gap-2.5 px-3 py-2'
            }`}
          >
            <FileText className="w-4 h-4 shrink-0" />
            {!isCompact && <span className="whitespace-nowrap">Gerar FICAI</span>}
          </button>
        )}

        <button
          type="button"
          onClick={toggleOffline}
          title={
            isOffline
              ? 'Desativar modo offline (sincronizar)'
              : 'Ativar simulação de modo offline'
          }
          className={`w-full min-h-[38px] flex items-center rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
            isCompact ? 'justify-center px-2 py-2' : 'justify-between px-3 py-2'
          } ${
            isOffline
              ? 'bg-amber-50 text-amber-800 border-amber-300'
              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
          }`}
        >
          <span className="flex items-center gap-2 min-w-0">
            {isOffline ? (
              <WifiOff className="w-4 h-4 text-amber-600 shrink-0" />
            ) : (
              <Wifi className="w-4 h-4 text-emerald-600 shrink-0" />
            )}
            {!isCompact && (
              <span className="whitespace-nowrap truncate">
                {isOffline ? 'Modo Offline' : 'Conectado (Online)'}
              </span>
            )}
          </span>
          {!isCompact && isOffline && offlineQueueCount > 0 && (
            <span className="font-mono tabular-nums text-[11px] font-bold text-amber-800">
              {offlineQueueCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            onOpenNotifications();
            onCloseMobile?.();
          }}
          title="Notificações Push no Celular do Professor"
          className={`w-full min-h-[38px] flex items-center rounded-lg text-xs font-medium bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 transition-colors cursor-pointer ${
            isCompact ? 'justify-center px-2 py-2 relative' : 'justify-between px-3 py-2'
          }`}
        >
          <span className="flex items-center gap-2 min-w-0">
            <Bell className="w-4 h-4 text-slate-600 shrink-0" />
            {!isCompact && <span className="whitespace-nowrap truncate">Notificações</span>}
          </span>
          {unreadNotificationsCount > 0 && (
            <span
              className={`font-mono tabular-nums text-[11px] font-bold text-rose-700 ${
                isCompact ? 'absolute top-1 right-1.5 text-[10px]' : ''
              }`}
            >
              {unreadNotificationsCount}
            </span>
          )}
        </button>

        {session.role === 'admin' && session.licenseInfo && onOpenLicenseRenewal && (
          <button
            type="button"
            onClick={() => {
              onOpenLicenseRenewal();
              onCloseMobile?.();
            }}
            title="Gerenciar licença de 30 dias e pagamento mensal"
            className={`w-full min-h-[38px] flex items-center rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
              isCompact ? 'justify-center px-2 py-2' : 'justify-between px-3 py-2'
            } ${
              session.licenseInfo.daysRemaining <= 5 || session.licenseInfo.isExpired
                ? 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            <span className="flex items-center gap-2 min-w-0">
              <CalendarClock className="w-4 h-4 text-emerald-600 shrink-0" />
              {!isCompact && <span className="whitespace-nowrap truncate">Licença Mensal</span>}
            </span>
            {!isCompact && (
              <span className="font-mono tabular-nums text-[11px]">
                {session.licenseInfo.daysRemaining}d
              </span>
            )}
          </button>
        )}

        {session.role === 'admin' && (
          <button
            type="button"
            onClick={() => {
              onOpenBusinessModel();
              onCloseMobile?.();
            }}
            title="Plano B2B/B2G"
            className={`w-full min-h-[38px] flex items-center rounded-lg text-xs font-medium text-slate-700 bg-slate-100 border border-slate-200 hover:bg-slate-200 transition-colors cursor-pointer ${
              isCompact ? 'justify-center px-2 py-2' : 'gap-2.5 px-3 py-2'
            }`}
          >
            <Building2 className="w-4 h-4 text-slate-600 shrink-0" />
            {!isCompact && <span className="whitespace-nowrap truncate">Plano B2B/B2G</span>}
          </button>
        )}
      </div>

      {/* User Session + Logout Footer */}
      <div className="p-2.5 border-t border-slate-200 bg-slate-50/70 shrink-0">
        {!isCompact ? (
          <div className="flex items-center justify-between gap-2 px-1.5 py-1">
            <div
              className="flex items-center gap-2 min-w-0"
              title={`${session.displayName} (${session.email}) · ${session.roleTitle}`}
            >
              {session.role === 'admin' ? (
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <User className="w-4 h-4 text-slate-500 shrink-0" />
              )}
              <div className="min-w-0 leading-tight">
                <div className="truncate text-xs font-semibold text-slate-800">
                  {session.displayName}
                </div>
                <div className="truncate text-[11px] text-slate-500">{session.email}</div>
              </div>
            </div>
            <button
              type="button"
              onClick={onLogout}
              title="Encerrar sessão"
              aria-label="Encerrar sessão"
              className="p-2 text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition-colors shrink-0 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onLogout}
            title="Encerrar sessão"
            aria-label="Encerrar sessão"
            className="w-full p-2 flex justify-center text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Left Vertical Toolbar (Admin & Operator) */}
      <aside
        className={`no-print hidden lg:flex lg:flex-col lg:sticky lg:top-0 lg:h-screen shrink-0 border-r border-slate-200 bg-white z-30 transition-[width] duration-150 ${
          collapsed ? 'w-[74px]' : 'w-64'
        }`}
      >
        {renderSidebarBody(collapsed)}
      </aside>

      {/* Mobile Compact Header Bar (<15% viewport height) */}
      <header className="no-print lg:hidden sticky top-0 z-40 bg-white border-b border-slate-200">
        <div className="px-4 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              aria-label="Abrir barra lateral de operações"
              className="p-2 -ml-1 text-slate-700 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
            >
              <Menu className="w-5 h-5" />
            </button>
            <EduRadarLogo size="sm" subtitle={undefined} />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenNotifications}
              title="Notificações"
              className="relative p-2 text-slate-600 hover:text-slate-900 bg-slate-50 border border-slate-200 rounded-lg"
            >
              <Bell className="w-4 h-4" />
              {unreadNotificationsCount > 0 && (
                <span className="absolute -top-1 -right-1 px-1 min-w-[16px] h-4 rounded-full bg-rose-600 text-white text-[10px] font-mono font-bold flex items-center justify-center">
                  {unreadNotificationsCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={onLogout}
              title="Encerrar sessão"
              className="p-2 text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded-lg"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Left Drawer */}
      {mobileDrawerOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/50"
            onClick={() => setMobileDrawerOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] h-full bg-white border-r border-slate-200 shadow-xl z-10">
            {renderSidebarBody(false, () => setMobileDrawerOpen(false))}
          </aside>
        </div>
      )}
    </>
  );
};
