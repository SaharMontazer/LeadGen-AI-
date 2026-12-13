import React, { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth, signOutUser, testConnection } from './lib/firebase';
import {
  ensureUserWorkspace,
  purgeAllSearchAndActivityHistory,
  seedSampleWorkspace,
  subscribeCampaigns,
  subscribeClients,
  subscribeLeads,
  subscribeOnboarding,
  subscribeOutreachDrafts,
  subscribeOutreachLists,
  subscribeStrategies,
  subscribeUserPrivateProfile,
  subscribeUserWorkspace,
} from './lib/firestoreService';
import type {
  AppView,
  Campaign,
  CampaignStrategy,
  Client,
  Lead,
  OnboardingSubmission,
  OutreachDraft,
  OutreachList,
  UserPrivateProfile,
  UserWorkspace,
} from './types/models';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthView } from './components/AuthView';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { ToastBanner, type NotificationBanner } from './components/ToastBanner';
import { DashboardView } from './components/views/DashboardView';
import { LeadGenBotView } from './components/views/LeadGenBotView';
import { DiscoverClientsView } from './components/views/DiscoverClientsView';
import { ClientsView } from './components/views/ClientsView';
import { OnboardingView } from './components/views/OnboardingView';
import { StrategistView } from './components/views/StrategistView';
import { CampaignsView } from './components/views/CampaignsView';
import { LeadsView } from './components/views/LeadsView';
import { OutreachView } from './components/views/OutreachView';
import { SettingsView } from './components/views/SettingsView';

function WorkspaceApp() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [activeView, setActiveView] = useState<AppView>('leadgen-bot');
  const [selectedClientId, setSelectedClientId] = useState<string>('all');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [notification, setNotification] = useState<NotificationBanner | null>(null);

  // Firestore real-time state
  const [loadingData, setLoadingData] = useState(true);
  const [workspace, setWorkspace] = useState<UserWorkspace | null>(null);
  const [privateProfile, setPrivateProfile] = useState<UserPrivateProfile | null>(null);
  const [clients, setClients] = useState<Client[]>([]);
  const [submissions, setSubmissions] = useState<OnboardingSubmission[]>([]);
  const [strategies, setStrategies] = useState<CampaignStrategy[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [outreachDrafts, setOutreachDrafts] = useState<OutreachDraft[]>([]);
  const [outreachLists, setOutreachLists] = useState<OutreachList[]>([]);

  // Cross-module handoff state
  const [seedingSample, setSeedingSample] = useState(false);
  const [createClientSignal, setCreateClientSignal] = useState(0);
  const [createCampaignSignal, setCreateCampaignSignal] = useState(0);
  const [createLeadSignal, setCreateLeadSignal] = useState(0);
  const [createOutreachListSignal, setCreateOutreachListSignal] = useState(0);
  const [resetBotSignal, setResetBotSignal] = useState(0);
  const [preselectedSubmission, setPreselectedSubmission] =
    useState<OnboardingSubmission | null>(null);
  const [preselectedStrategy, setPreselectedStrategy] =
    useState<CampaignStrategy | null>(null);
  const [preselectedLead, setPreselectedLead] = useState<Lead | null>(null);
  const [preselectedLeads, setPreselectedLeads] = useState<Lead[]>([]);
  const [activeOutreachListId, setActiveOutreachListId] = useState<string>('');

  useEffect(() => {
    void testConnection();
    try {
      window.localStorage.removeItem('leadgen_auto_run_due');
    } catch {
      // ignore storage access errors
    }
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        try {
          await ensureUserWorkspace(
            nextUser.uid,
            nextUser.email ?? '',
            nextUser.displayName ?? 'Workspace Owner'
          );
          if (nextUser.emailVerified) {
            void purgeAllSearchAndActivityHistory(nextUser.uid).catch(() => {});
          }
        } catch (err) {
          console.error('Failed to ensure workspace profile:', err);
        }
      }
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!authReady || !user) {
      setClients([]);
      setSubmissions([]);
      setStrategies([]);
      setCampaigns([]);
      setLeads([]);
      setOutreachDrafts([]);
      setOutreachLists([]);
      setActiveOutreachListId('');
      setWorkspace(null);
      setPrivateProfile(null);
      setLoadingData(false);
      return;
    }

    setLoadingData(true);
    let readyFlags = 0;
    const markLoaded = () => {
      readyFlags += 1;
      if (readyFlags >= 7) {
        setLoadingData(false);
      }
    };

    const unsubs = [
      subscribeUserWorkspace(user.uid, (ws) => setWorkspace(ws)),
      subscribeUserPrivateProfile(user.uid, (priv) => setPrivateProfile(priv)),
      subscribeClients(user.uid, (items) => {
        setClients(items);
        markLoaded();
      }),
      subscribeOnboarding(user.uid, (items) => {
        setSubmissions(items);
        markLoaded();
      }),
      subscribeStrategies(user.uid, (items) => {
        setStrategies(items);
        markLoaded();
      }),
      subscribeCampaigns(user.uid, (items) => {
        setCampaigns(items);
        markLoaded();
      }),
      subscribeLeads(user.uid, (items) => {
        setLeads(items);
        markLoaded();
      }),
      subscribeOutreachDrafts(user.uid, (items) => {
        setOutreachDrafts(items);
        markLoaded();
      }),
      subscribeOutreachLists(user.uid, (items) => {
        setOutreachLists(items);
        markLoaded();
      }),
    ];

    const fallbackTimer = setTimeout(() => setLoadingData(false), 1500);
    return () => {
      clearTimeout(fallbackTimer);
      unsubs.forEach((u) => u());
    };
  }, [authReady, user]);

  useEffect(() => {
    if (!notification) return;
    const timer = setTimeout(() => setNotification(null), 6000);
    return () => clearTimeout(timer);
  }, [notification]);

  useEffect(() => {
    if (!loadingData && selectedClientId !== 'all' && !clients.some((c) => c.id === selectedClientId)) {
      setSelectedClientId('all');
    }
  }, [loadingData, selectedClientId, clients]);

  const notify = (type: 'success' | 'error', message: string) => {
    setNotification({ type, message });
  };

  const handleSeedSample = async () => {
    if (!user) return;
    setSeedingSample(true);
    try {
      await seedSampleWorkspace(user.uid);
      notify('success', 'Loaded clearly labeled sample clients, strategy, campaigns, and leads.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Unable to load sample data.');
    } finally {
      setSeedingSample(false);
    }
  };

  const handleSignOut = async () => {
    await signOutUser();
    setActiveView('leadgen-bot');
    setSelectedClientId('all');
  };

  const handleTopBarAction = () => {
    if (activeView === 'leadgen-bot') {
      setResetBotSignal((n) => n + 1);
      return;
    }
    if (activeView === 'leads') {
      setCreateLeadSignal((n) => n + 1);
      return;
    }
    if (activeView === 'outreach') {
      setCreateOutreachListSignal((n) => n + 1);
      return;
    }
    if (activeView === 'campaigns') {
      setCreateCampaignSignal((n) => n + 1);
      return;
    }
    if (activeView === 'clients') {
      setCreateClientSignal((n) => n + 1);
      return;
    }
  };

  const primaryActionLabel =
    activeView === 'leadgen-bot'
      ? 'New Search'
      : activeView === 'leads'
        ? 'Import CSV'
        : activeView === 'outreach'
          ? 'New List'
          : activeView === 'campaigns'
            ? 'New Campaign'
            : activeView === 'clients'
              ? 'New Client'
              : null;

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-sm font-medium text-slate-600">Loading LeadGen AI workspace...</div>
      </div>
    );
  }

  if (!user) {
    return <AuthView />;
  }

  const pendingOutreachCount = outreachDrafts.filter(
    (d) => d.approvalStatus === 'pending_review'
  ).length;

  return (
    <div className="min-h-screen bg-slate-50 flex">
      <Sidebar
        activeView={activeView}
        onNavigate={setActiveView}
        userDisplayName={workspace?.displayName || user.displayName || 'Workspace Owner'}
        userEmail={user.email || privateProfile?.email || ''}
        userPhotoUrl={user.photoURL}
        onSignOut={handleSignOut}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
        leadsCount={leads.length}
        pendingOutreachCount={pendingOutreachCount}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <TopBar
          activeView={activeView}
          onOpenMobileNav={() => setMobileNavOpen(true)}
          onPrimaryAction={handleTopBarAction}
          primaryActionLabel={primaryActionLabel}
        />

        <main className="flex-1 px-4 py-6 sm:px-8 sm:py-7 max-w-[1360px] w-full mx-auto">
          <ToastBanner notification={notification} onDismiss={() => setNotification(null)} />

          {activeView === 'dashboard' && (
            <DashboardView
              clients={clients}
              campaigns={campaigns}
              leads={leads}
              strategies={strategies}
              outreachDrafts={outreachDrafts}
              selectedClientId={selectedClientId}
              loadingData={loadingData}
              seedingSample={seedingSample}
              onSeedSample={handleSeedSample}
              onNavigate={setActiveView}
              onSelectClient={setSelectedClientId}
            />
          )}

          {activeView === 'leadgen-bot' && (
            <LeadGenBotView
              uid={user.uid}
              clients={clients}
              campaigns={campaigns}
              strategies={strategies}
              submissions={submissions}
              selectedClientId={selectedClientId}
              defaultTone={workspace?.defaultTone ?? 'Consultative'}
              defaultLength={workspace?.defaultOutreachLength ?? 'Medium'}
              workspaceOrgName={workspace?.organizationName}
              resetBotSignal={resetBotSignal}
              onNotify={notify}
              onNavigate={setActiveView}
              onOpenLeadInOutreach={(lead) => {
                setPreselectedLead(lead);
                setPreselectedLeads([lead]);
                setActiveView('outreach');
              }}
            />
          )}

          {activeView === 'discover' && (
            <DiscoverClientsView
              uid={user.uid}
              clients={clients}
              campaigns={campaigns}
              strategies={strategies}
              submissions={submissions}
              selectedClientId={selectedClientId}
              onNotify={notify}
              onNavigate={setActiveView}
            />
          )}

          {activeView === 'clients' && (
            <ClientsView
              uid={user.uid}
              clients={clients}
              campaigns={campaigns}
              leads={leads}
              strategies={strategies}
              submissions={submissions}
              openCreateModalSignal={createClientSignal}
              onNotify={notify}
              onSelectClientAndNavigate={(cId, view) => {
                setSelectedClientId(cId);
                setActiveView(view);
              }}
            />
          )}

          {activeView === 'onboarding' && (
            <OnboardingView
              uid={user.uid}
              clients={clients}
              submissions={submissions}
              selectedClientId={selectedClientId}
              onNotify={notify}
              onLaunchStrategist={(sub) => {
                setPreselectedSubmission(sub);
                setActiveView('strategist');
              }}
            />
          )}

          {activeView === 'strategist' && (
            <StrategistView
              uid={user.uid}
              clients={clients}
              submissions={submissions}
              strategies={strategies}
              selectedClientId={selectedClientId}
              defaultTone={workspace?.defaultTone ?? 'Consultative'}
              preselectedSubmission={preselectedSubmission}
              onNotify={notify}
              onCreateCampaignFromStrategy={(strat) => {
                setPreselectedStrategy(strat);
                setActiveView('campaigns');
              }}
            />
          )}

          {activeView === 'campaigns' && (
            <CampaignsView
              uid={user.uid}
              clients={clients}
              campaigns={campaigns}
              strategies={strategies}
              leads={leads}
              selectedClientId={selectedClientId}
              preselectedStrategy={preselectedStrategy}
              openCreateModalSignal={createCampaignSignal}
              onNotify={notify}
              onNavigate={setActiveView}
            />
          )}

          {activeView === 'leads' && (
            <LeadsView
              uid={user.uid}
              clients={clients}
              campaigns={campaigns}
              strategies={strategies}
              leads={leads}
              outreachLists={outreachLists}
              selectedClientId={selectedClientId}
              qualificationThreshold={workspace?.qualificationThreshold ?? 70}
              openCreateModalSignal={createLeadSignal}
              onNotify={notify}
              onNavigate={setActiveView}
              onDraftOutreachForLead={(lead) => {
                setPreselectedLead(lead);
                setPreselectedLeads([lead]);
                setActiveView('outreach');
              }}
              onOpenOutreachList={(listId) => {
                setActiveOutreachListId(listId);
                setActiveView('outreach');
              }}
              onTransferredToClient={() => {
                setSelectedClientId('all');
                setActiveView('clients');
              }}
            />
          )}

          {activeView === 'outreach' && (
            <OutreachView
              uid={user.uid}
              clients={clients}
              campaigns={campaigns}
              leads={leads}
              drafts={outreachDrafts}
              outreachLists={outreachLists}
              activeOutreachListId={activeOutreachListId}
              openCreateListSignal={createOutreachListSignal}
              onSelectOutreachList={setActiveOutreachListId}
              selectedClientId={selectedClientId}
              defaultTone={workspace?.defaultTone ?? 'Consultative'}
              defaultLength={workspace?.defaultOutreachLength ?? 'Medium'}
              workspaceOrgName={workspace?.organizationName}
              preselectedLead={preselectedLead}
              preselectedLeads={preselectedLeads}
              onClearPreselectedLeads={() => {
                setPreselectedLeads([]);
                setPreselectedLead(null);
              }}
              onNotify={notify}
              onNavigate={setActiveView}
            />
          )}

          {activeView === 'settings' && (
            <SettingsView
              uid={user.uid}
              userEmail={user.email ?? privateProfile?.email ?? ''}
              workspace={workspace}
              privateProfile={privateProfile}
              clients={clients}
              submissions={submissions}
              strategies={strategies}
              campaigns={campaigns}
              leads={leads}
              outreachDrafts={outreachDrafts}
              onSignOut={handleSignOut}
              onNotify={notify}
            />
          )}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <WorkspaceApp />
    </ErrorBoundary>
  );
}
