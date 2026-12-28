export function SignIn({ error, onSignIn }: { error: string | null; onSignIn: () => void }) {
  return (
    <div className="screen">
      <h1 className="app-title">What am I doing?</h1>
      <button className="primary" onClick={onSignIn}>
        Sign in with Google
      </button>
      {error && <p className="error">{error}</p>}
    </div>
  )
}
