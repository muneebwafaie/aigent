import Link from 'next/link';
export default function Home() {
  return <main className="hero"><div className="eyebrow">Basic pilot</div><h1>Your business, in one place</h1><p>A workspace for the website and the work it brings. Sign in with the account your pilot operator has connected to your business.</p><div className="actions"><Link className="button" href="/sign-in">Owner sign in</Link></div><p>Pilot workspaces are set up by the team. Signing in does not create a new business.</p></main>;
}
