import Head from 'next/head';
import BrandFont from '../components/BrandFont';
import AdminDashboard from '../components/admin/AdminDashboard';

// The VaRoom admin dashboard (its own sign-in; no app shell). Text uses the
// system font like the app shell; the "VaRoom" logo's Fraunces loads here,
// under the shell's own key, so it is requested once.
export default function AdminPage() {
  return (
    <>
      <Head>
        <title>VaRoom Admin</title>
        <meta name="robots" content="noindex, nofollow" />
      </Head>
      <BrandFont />
      <AdminDashboard />
    </>
  );
}
