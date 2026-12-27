import { useEffect } from 'react';
import { Layout } from './components/Layout';
import { useAppStore } from './store/useAppStore';
import { RidePage } from './pages/RidePage';
import { PlansPage } from './pages/PlansPage';
import { WorkoutsPage } from './pages/WorkoutsPage';
import { RoutesPage } from './pages/RoutesPage';
import { SensorsPage } from './pages/SensorsPage';
import { HistoryPage } from './pages/HistoryPage';
import { ProfilePage } from './pages/ProfilePage';

export function App() {
  const init = useAppStore((s) => s.init);
  const dbReady = useAppStore((s) => s.dbReady);
  const activeTab = useAppStore((s) => s.activeTab);

  useEffect(() => {
    void init();
  }, [init]);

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

  return (
    <Layout>
      {activeTab === 'ride' && <RidePage />}
      {activeTab === 'plans' && <PlansPage />}
      {activeTab === 'workouts' && <WorkoutsPage />}
      {activeTab === 'routes' && <RoutesPage />}
      {activeTab === 'sensors' && <SensorsPage />}
      {activeTab === 'history' && <HistoryPage />}
      {activeTab === 'profile' && <ProfilePage />}
    </Layout>
  );
}

export default App;
