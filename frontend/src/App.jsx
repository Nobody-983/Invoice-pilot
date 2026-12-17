import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AppProvider, useApp } from './context/AppContext';
import { ConfirmModal, ToastContainer } from './components/ui/Primitives';
import AppLayout from './components/layout/AppLayout';
import LandingPage from './pages/LandingPage';
import { LoginPage, RegisterPage } from './pages/AuthPages';
import { FreelancerDashboard, ClientDashboard } from './pages/Dashboards';
import ProjectCreationPage from './pages/ProjectCreationPage';
import AgreementEditorPage from './pages/AgreementEditorPage';
import ProjectWorkspacePage from './pages/ProjectWorkspacePage';
import MilestoneTimelinePage from './pages/MilestoneTimelinePage';
import DeliveryReviewPage from './pages/DeliveryReviewPage';
import DisputeWorkspacePage from './pages/DisputeWorkspacePage';
import InvoiceCentrePage from './pages/InvoiceCentrePage';
import FinancialAnalyticsPage from './pages/FinancialAnalyticsPage';
import WalletSettingsPage from './pages/WalletSettingsPage';

function AppRoutes() {
  const { toasts, dismissToast, confirmState } = useApp();

  return (
    <>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />

        <Route element={<AppLayout />}>
          <Route path="/dashboard" element={<FreelancerDashboard />} />
          <Route path="/client" element={<ClientDashboard />} />
          <Route path="/projects/new" element={<ProjectCreationPage />} />
          <Route path="/projects/:id" element={<ProjectWorkspacePage />} />
          <Route path="/projects/:id/agreement" element={<AgreementEditorPage />} />
          <Route path="/projects/:id/timeline" element={<MilestoneTimelinePage />} />
          <Route path="/projects/:id/review" element={<DeliveryReviewPage />} />
          <Route path="/disputes" element={<DisputeWorkspacePage />} />
          <Route path="/disputes/:id" element={<DisputeWorkspacePage />} />
          <Route path="/invoices" element={<InvoiceCentrePage />} />
          <Route path="/analytics" element={<FinancialAnalyticsPage />} />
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
