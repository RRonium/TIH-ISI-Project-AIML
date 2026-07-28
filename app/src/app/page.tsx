import AuthGate from '../components/AuthGate';
import Wizard from '../components/Wizard';

export default function Home() {
  return (
    <AuthGate>
      <Wizard />
    </AuthGate>
  );
}
