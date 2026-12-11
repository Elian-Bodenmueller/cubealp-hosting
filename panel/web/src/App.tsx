import { Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider, useAuth } from "./AuthContext";
import Login from "./pages/Login";
import CreateServer from "./pages/CreateServer";
import Signup from "./pages/Signup";
import Dashboard from "./pages/Dashboard";
import ServerDetail from "./pages/ServerDetail";
import Plans from "./pages/Plans";
import Admin from "./pages/Admin";
import AdminReddit from "./pages/AdminReddit";
import Landing from "./pages/Landing";
import JoinPage from "./pages/JoinPage";
import Legal from "./pages/Legal";
import { ForgotPassword, ResetPassword } from "./pages/PasswordReset";

function RequireAuth({ children, admin }: { children: React.ReactNode; admin?: boolean }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="centered muted">Loading…</div>;
  if (!user) return <Navigate to="/login" replace />;
  if (admin && !user.is_admin) return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}

export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/join/:slug" element={<JoinPage />} />
        <Route path="/impressum" element={<Legal page="impressum" />} />
        <Route path="/terms" element={<Legal page="terms" />} />
        <Route path="/privacy" element={<Legal page="privacy" />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/login" element={<Login />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/create" element={<CreateServer />} />
        <Route path="/dashboard" element={<RequireAuth><Dashboard /></RequireAuth>} />
        <Route path="/plans" element={<RequireAuth><Plans /></RequireAuth>} />
        <Route path="/servers/:id" element={<RequireAuth><ServerDetail /></RequireAuth>} />
        <Route path="/admin" element={<RequireAuth admin><Admin /></RequireAuth>} />
        <Route path="/admin/reddit" element={<RequireAuth admin><AdminReddit /></RequireAuth>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AuthProvider>
  );
}
