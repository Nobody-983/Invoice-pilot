import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AppProvider, useApp } from './context/AppContext';
import { ConfirmModal, ToastContainer } from './components/ui/Primitives';
import AppLayout from './components/layout/AppLayout';
import LandingPage from './pages/LandingPage';
import { LoginPage } from './pages/AuthPages';
import { FreelancerDashboard, EmployerDashboard } from './pages/Dashboards';
import ProjectsPage from './pages/ProjectsPage';
import MessagesPage from './pages/MessagesPage';
import ProjectCreationPage from './pages/ProjectCreationPage';
import AgreementEditorPage from './pages/AgreementEditorPage';
import ProjectWorkspacePage from './pages/ProjectWorkspacePage';
import MilestoneTimelinePage from './pages/MilestoneTimelinePage';
import DeliveryReviewPage from './pages/DeliveryReviewPage';
import DisputeWorkspacePage from './pages/DisputeWorkspacePage';
import InvoiceCentrePage from './pages/InvoiceCentrePage';
import PublicInvoicePage from './pages/PublicInvoicePage';
import WalletSettingsPage from './pages/WalletSettingsPage';

function RoleDashboard() {
  const { user } = useApp();
  return user?.role === 'client' ? <EmployerDashboard /> : <FreelancerDashboard />;
}

function AppRoutes() {
  const { toasts, dismissToast, confirmState } = useApp();

  return (
    <>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<Navigate to="/login" replace />} />
        <Route path="/invoice/:token" element={<PublicInvoicePage />} />

        <Route element={<AppLayout />}>
          <Route path="/dashboard" element={<RoleDashboard />} />
          <Route path="/client" element={<Navigate to="/dashboard" replace />} />
          <Route path="/projects" element={<ProjectsPage />} />
          <Route path="/projects/new" element={<ProjectCreationPage />} />
          <Route path="/projects/:id" element={<ProjectWorkspacePage />} />
          <Route path="/projects/:id/agreement" element={<AgreementEditorPage />} />
          <Route path="/projects/:id/timeline" element={<MilestoneTimelinePage />} />
          <Route path="/projects/:id/review" element={<DeliveryReviewPage />} />
          <Route path="/disputes" element={<DisputeWorkspacePage />} />
          <Route path="/disputes/:id" element={<DisputeWorkspacePage />} />
          <Route path="/messages" element={<MessagesPage />} />
          <Route path="/invoices" element={<InvoiceCentrePage />} />
          <Route path="/settings" element={<WalletSettingsPage />} />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>

      <ConfirmModal state={confirmState} />
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AppProvider>
        <AppRoutes />
      </AppProvider>
    </BrowserRouter>
  );
}
