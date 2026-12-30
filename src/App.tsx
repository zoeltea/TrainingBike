import { useEffect } from 'react';
import { Layout } from './components/Layout';
import { useAppStore } from './store/useAppStore';
import { useOnlineStore } from './store/useOnlineStore';
import { ModeSelectorScreen } from './pages/ModeSelectorScreen';
import { AuthScreen } from './pages/AuthScreen';
import { LocalMigrationModal } from './components/LocalMigrationModal';
import { RidePage } from './pages/RidePage';
import { OnlineHubPage } from './pages/OnlineHubPage';
import { PlansPage } from './pages/PlansPage';
import { WorkoutsPage } from './pages/WorkoutsPage';
import { RoutesPage } from './pages/RoutesPage';
import { SensorsPage } from './pages/SensorsPage';
import { HistoryPage } from './pages/HistoryPage';
import { GaragePage } from './pages/GaragePage';
import { ProfilePage } from './pages/ProfilePage';
import { preloadCoreGlbAssets } from './core/world3d/glbAssetLoader';
import { preloadCoreSceneryAssets } from './core/world3d/sceneryAssetLoader';
import { loadBandungWorldManifest } from './core/world3d/worldManifestLoader';

export function App() {
  const init = useAppStore((s) => s.init);
  const dbReady = useAppStore((s) => s.dbReady);
  const activeTab = useAppStore((s) => s.activeTab);

  const bootstrapOnline = useOnlineStore((s) => s.bootstrap);
  const entryState = useOnlineStore((s) => s.entryState);

  useEffect(() => {
    void init();
    // Pre-warm modular cyclist, bike & core Indonesian scenery GLBs immediately at app boot
    // so entering 3D World or Garage mounts real GLB models on frame 0 with zero blink!
    void preloadCoreGlbAssets();
    void preloadCoreSceneryAssets();
    void loadBandungWorldManifest().catch(() => undefined);
  }, [init]);

  useEffect(() => {
    if (dbReady) {
      void bootstrapOnline();
    }
  }, [dbReady, bootstrapOnline]);

  if (!dbReady) {
    return (
      <div className="min-h-screen bg-[#0c0d0f] text-[#f4f4f2] flex items-center justify-center">
        <div className="text-center space-y-3">
          <div className="w-7 h-7 border-2 border-[#f05423] border-t-transparent rounded-full animate-spin mx-auto" />
          <div className="text-xs font-mono uppercase tracking-[0.18em] text-[#8c919a]">
            Memuat database offline
          </div>
        </div>
      </div>
    );
  }

  // Gate before entering dashboard: Offline vs Online (auto-disabled when offline)
  if (entryState === 'gate') {
    return <ModeSelectorScreen />;
  }
  if (entryState === 'auth') {
    return <AuthScreen />;
  }

  return (
    <Layout>
      {activeTab === 'ride' && <RidePage />}
      {activeTab === 'online' && <OnlineHubPage />}
      {activeTab === 'plans' && <PlansPage />}
      {activeTab === 'workouts' && <WorkoutsPage />}
      {activeTab === 'routes' && <RoutesPage />}
      {activeTab === 'sensors' && <SensorsPage />}
      {activeTab === 'history' && <HistoryPage />}
      {activeTab === 'garage' && <GaragePage />}
      {activeTab === 'profile' && <ProfilePage />}
      <LocalMigrationModal />
    </Layout>
  );
}

export default App;
