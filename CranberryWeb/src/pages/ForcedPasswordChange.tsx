import { useAuth } from '../auth/AuthContext'
import { ChangePasswordForm } from '../components/ChangePasswordForm'
import { useToast } from '../components/Toast'
import { useI18n } from '../i18n'
import { AuthLayout } from './AuthLayout'

/**
 * Shown instead of the app while the account still has the password it was created with.
 * The API refuses everything else until it is changed, so there is nowhere else to go.
 */
export default function ForcedPasswordChange() {
  const { signOut } = useAuth()
  const toast = useToast()
  const { t } = useI18n()
  return (
    <AuthLayout
      title={t('password.forcedTitle')}
      subtitle={t('password.forcedText')}
      footer={
        <button type="button" className="link-btn" onClick={signOut}>
          {t('common.signOut')}
        </button>
      }
    >
      <ChangePasswordForm block onDone={() => toast(t('password.changed'))} />
    </AuthLayout>
  )
}
