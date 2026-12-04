import { Alert, AlertDescription } from '@/components/ui/alert';
import { safeNextPath } from '@/lib/signInRedirect';
import { EmailAuthForm } from '../_components/EmailAuthForm';

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{
    next?: string | string[];
    error?: string | string[];
  }>;
}) {
  const { next, error } = await searchParams;

  return (
    <>
      <div className="max-w-3xl mx-auto text-center pb-8">
        <h1 className="text-4xl md:text-5xl font-bold text-foreground mb-4">
          Sign in to TropTix
        </h1>
        <p className="text-xl text-muted-foreground">
          New here? Enter your email and we&apos;ll create your account.
        </p>
      </div>

      {error === 'auth' && (
        <Alert variant="destructive" className="max-w-md mx-auto mb-6">
          <AlertDescription>
            We couldn&apos;t sign you in. Please try again.
          </AlertDescription>
        </Alert>
      )}

      <EmailAuthForm
        next={safeNextPath(typeof next === 'string' ? next : null)}
      />
    </>
  );
}
