/**
 * Data consent capture — Flow A (cooperative) and Flow B (farmer).
 *
 * "CoopScore Data Consent Specification" v1.0. The flow is a mandatory gate:
 * a cooperative cannot be registered and a farmer cannot be submitted until it
 * completes, and the server enforces that independently of this screen.
 *
 * Steps: notice -> one question per screen -> signer details -> voice
 * statement (cooperative) -> signature -> submit.
 *
 * Usability rules from section 10 are deliberate, not styling preferences:
 * one question per screen, large Yes/No buttons, no typing asked of the
 * signer, and a signature box big enough for a finger on a small phone.
 *
 * WHAT CHANGED IN THE REBUILD
 *
 * This is the one screen in the app a farmer or a cooperative leader looks at
 * themselves, over the agent's shoulder, while agreeing to something about
 * their own data. It was also the screen with the worst defects:
 *
 *   The "Yes" button painted a green tick (`theme.good`) on a green fill
 *   (`colors.primary`). The affirmative control in a legal consent flow was
 *   a blank green rectangle with the word Yes on it and an invisible icon.
 *
 *   Both choices were 1.5pt-bordered `TouchableOpacity`, so the pressed
 *   feedback was the whole control fading — on a consent tap, where the
 *   person needs to see that their answer registered, not that the button
 *   flickered.
 *
 *   The recording state was the character "●" coloured `colors.failure` and
 *   set in the body font. A bullet glyph is not a recording indicator.
 *
 *   Every size came through `spMin()`, which took the smaller of the width
 *   and height ratios — so on the 667pt and 640pt handsets this app is
 *   actually used on, the consent notice the agent must read aloud rendered
 *   at 0.78x: 15pt specified, about 11.7pt on screen.
 *
 * It is now one step per `Screen`, with a progress line, the notice in a
 * `Card`, the questions as two deliberate full-width choices with legible
 * icons, and the signer details on the shared `TextField`.
 */
import { useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '../../../components/Icon';
import { Button } from '../../../components/ui/Button';
import { TextField } from '../../../components/ui/Field';
import { Card, Screen, Section } from '../../../components/ui/Surface';
import { useLocation } from '../../../core/hooks/useLocation';
import { HIT, palette, radius, space, theme } from '../../../core/theme/tokens';
import { fontWeights } from '../../../core/theme/typography';
import { useResponsive } from '../../../core/theme/useResponsive';
import { showApiError } from '../../../core/utils/toast';
import * as consentApi from '../api/consentApi';
import { SignaturePad } from '../components/SignaturePad';
import { useVoiceStatement } from '../hooks/useVoiceStatement';
import {
  AGREEMENT_VERSION,
  CONSENT_NOTICE,
  MIN_VOICE_SECONDS,
  declinedRequiredItems,
  questionsFor,
  requiredItemsAgreed,
  type ConsentAnswers,
  type ConsentEntityType,
  type ConsentRecord,
} from '../model/consent';

type Step = 'notice' | 'questions' | 'signer' | 'voice' | 'signature' | 'submitting';

export interface ConsentFlowProps {
  entityType: ConsentEntityType;
  /** Required for a farmer: constrains F3 to the cooperative's decision. */
  cooperativeId?: string;
  /** Pre-fills the signer, e.g. the cooperative leader already entered. */
  defaultSignerName?: string;
  defaultSignerPhone?: string;
  /** Called with the consent id once it is recorded. */
  onComplete: (consent: ConsentRecord) => void;
  onCancel?: () => void;
}

export function ConsentFlowScreen({
  entityType,
  cooperativeId,
  defaultSignerName = '',
  defaultSignerPhone = '',
  onComplete,
  onCancel,
}: ConsentFlowProps) {
  const router = useRouter();
  const { type } = useResponsive();
  const questions = useMemo(() => questionsFor(entityType), [entityType]);

  const [step, setStep] = useState<Step>('notice');
  const [questionIndex, setQuestionIndex] = useState(0);
  const [answers, setAnswers] = useState<ConsentAnswers>({});

  const [signerName, setSignerName] = useState(defaultSignerName);
  const [signerRole, setSignerRole] = useState(entityType === 'cooperative' ? 'Leader' : '');
  const [signerPhone, setSignerPhone] = useState(defaultSignerPhone);
  const [signerEmail, setSignerEmail] = useState('');
  const [signatureSvg, setSignatureSvg] = useState<string | null>(null);
  const [unableToSign, setUnableToSign] = useState(false);

  const voice = useVoiceStatement();
  const { fetchLocation } = useLocation();

  // Where the consent was collected (spec 7: gps_location). Captured at
  // submit, not on mount, so a refused permission never blocks the flow.
  const [coords, setCoords] = useState<{ latitude: number; longitude: number } | null>(null);

  const isCooperative = entityType === 'cooperative';
  const current = questions[questionIndex];

  // A declined required item ends the flow. The spec is explicit that the
  // person is not registered and the attempt is logged without personal
  // details — so nothing captured here is sent.
  const declined = declinedRequiredItems(entityType, answers);
  const blocked = declined.length > 0;

  const answer = useCallback(
    (value: boolean) => {
      const q = questions[questionIndex];
      if (!q) return;
      setAnswers((prev) => ({ ...prev, [q.id]: value }));

      if (q.required && value === false) return; // falls through to the blocked view
      if (questionIndex + 1 < questions.length) setQuestionIndex((i) => i + 1);
      else setStep('signer');
    },
    [questionIndex, questions],
  );

  const submit = useCallback(async () => {
    setStep('submitting');
    try {
      const where = coords ?? (await fetchLocation().catch(() => null));
      if (where && !coords) setCoords(where);
      let signatureFile: string | undefined;
      let voiceFile: string | undefined;

      if (signatureSvg) {
        // Written to a data URI rather than a temp file: the upload helper
        // takes a uri, and this avoids a filesystem round trip for a few KB.
        const uri = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(signatureSvg)))}`;
        signatureFile = await consentApi.uploadSignature(uri);
      }
      if (voice.statement) {
        voiceFile = await consentApi.uploadVoice(voice.statement.uri);
      }

      const record = await consentApi.recordConsent({
        entityType,
        cooperativeId,
        agreementVersion: AGREEMENT_VERSION,
        language: 'en',
        itemResponses: answers,
        signerName: signerName.trim(),
        signerRole: signerRole.trim() || undefined,
        signerPhone: signerPhone.trim() || undefined,
        signerEmail: signerEmail.trim() || undefined,
        signatureFile,
        voiceFile,
        voiceDurationSeconds: voice.statement?.durationSeconds,
        unableToSign,
        timestampDevice: new Date().toISOString(),
        gpsLatitude: where?.latitude,
        gpsLongitude: where?.longitude,
      });

      onComplete(record);
    } catch (err) {
      showApiError(err, 'Could not record consent');
      setStep('signature');
    }
  }, [
    answers,
    coords,
    fetchLocation,
    cooperativeId,
    entityType,
    onComplete,
    signatureSvg,
    signerEmail,
    signerName,
    signerPhone,
    signerRole,
    unableToSign,
    voice.statement,
  ]);

  const goBack = () => (onCancel ? onCancel() : router.back());

  /* ───────────────────────────────────────────────────────────── blocked */

  if (blocked) {
    return (
      <Screen scroll={false} title="Consent" onBack={goBack}>
        <View style={styles.centred}>
          <View style={styles.blockedMark}>
            <Icon.Warning size={28} color={theme.bad} />
          </View>
          <Text style={[type('heading'), styles.centredTitle]}>
            {isCooperative ? 'Cannot be registered' : 'Cannot be registered'}
          </Text>
          <Text style={[type('body'), styles.centredBody]}>
            {isCooperative
              ? 'All of the required agreements are needed before a cooperative can be registered. Nothing has been saved.'
              : 'Both required agreements are needed before a farmer can be registered. Nothing has been saved.'}
          </Text>
          <Button label="Back" variant="secondary" onPress={goBack} style={styles.blockedAction} />
        </View>
      </Screen>
    );
  }

  /* ───────────────────────────────────────────────────────────── notice */

  if (step === 'notice') {
    return (
      <Screen
        title={isCooperative ? 'Cooperative consent' : 'Farmer consent'}
        onBack={goBack}
        footer={
          <Button label="I have read this aloud" onPress={() => setStep('questions')} />
        }
      >
        <Text style={[type('title'), styles.heading]}>Read this aloud</Text>
        <Text style={[type('body'), styles.help]}>
          Read the notice below to the {isCooperative ? 'cooperative leader' : 'farmer'} in a
          language they understand, then continue.
        </Text>

        <Card style={styles.noticeCard}>
          <Text style={[type('body'), styles.notice]}>{CONSENT_NOTICE[entityType]}</Text>
        </Card>
      </Screen>
    );
  }

  /* ─────────────────────────────────────────────────────────── questions */

  if (step === 'questions' && current) {
    return (
      <Screen
        title={isCooperative ? 'Cooperative consent' : 'Farmer consent'}
        onBack={questionIndex > 0 ? () => setQuestionIndex((i) => i - 1) : goBack}
      >
        {/*
          Progress as a bar as well as a count. The person being asked is
          agreeing to several separate things one at a time and has no other
          way to tell how much is left.
        */}
        <View style={styles.progress}>
          <Text style={[type('label'), styles.progressText]}>
            Question {questionIndex + 1} of {questions.length}
          </Text>
          <View style={styles.track}>
            <View
              style={[
                styles.trackFill,
                { width: `${((questionIndex + 1) / questions.length) * 100}%` },
              ]}
            />
          </View>
        </View>

        <Text style={[type('heading'), styles.question]}>{current.prompt}</Text>

        {current.required ? (
          <Text style={[type('caption'), styles.requiredNote]}>
            This one is required to register.
          </Text>
        ) : (
          <Text style={[type('caption'), styles.help]}>
            They can say no to this one and still be registered.
          </Text>
        )}

        <View style={styles.choices}>
          <Choice
            tone="no"
            label="No"
            icon={Icon.Close}
            onPress={() => answer(false)}
            typeFor={type}
          />
          <Choice
            tone="yes"
            label="Yes"
            icon={Icon.Check}
            onPress={() => answer(true)}
            typeFor={type}
          />
        </View>
      </Screen>
    );
  }

  /* ────────────────────────────────────────────────────────────── signer */

  if (step === 'signer') {
    return (
      <Screen
        title={isCooperative ? 'Cooperative consent' : 'Farmer consent'}
        onBack={() => setStep('questions')}
        footer={
          <Button
            label="Continue"
            onPress={() => setStep(isCooperative ? 'voice' : 'signature')}
            disabled={signerName.trim().length < 2}
          />
        }
      >
        <Text style={[type('title'), styles.heading]}>Who is agreeing?</Text>

        <View style={styles.form}>
          <TextField
            label={isCooperative ? "Leader's name" : "Farmer's name"}
            required
            value={signerName}
            onChangeText={setSignerName}
            autoCapitalize="words"
            textContentType="name"
          />
          {isCooperative && (
            <TextField label="Role" value={signerRole} onChangeText={setSignerRole} />
          )}
          <TextField
            label="Phone number"
            icon={Icon.Phone}
            value={signerPhone}
            onChangeText={setSignerPhone}
            keyboardType="phone-pad"
          />
          <TextField
            label="Email address"
            icon={Icon.Email}
            hint="A 6-digit code is sent here to confirm the agreement. Without one, an administrator confirms it instead."
            value={signerEmail}
            onChangeText={setSignerEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
          />
        </View>
      </Screen>
    );
  }

  /* ─────────────────────────────────────────────────────────────── voice */

  if (step === 'voice') {
    const tooShort = Boolean(voice.statement) && !voice.isLongEnough;

    return (
      <Screen
        title="Cooperative consent"
        onBack={() => setStep('signer')}
        footer={
          <Button
            label="Continue"
            onPress={() => setStep('signature')}
            disabled={!voice.permissionDenied && tooShort}
          />
        }
      >
        <Text style={[type('title'), styles.heading]}>Record the statement</Text>
        <Text style={[type('body'), styles.help]}>
          Ask the leader to say: &ldquo;I am {signerName || '[name]'}, leader of this
          cooperative. I agree to the data consent.&rdquo;
        </Text>

        {voice.permissionDenied ? (
          <Card tone="wait" style={styles.noticeCard}>
            <View style={styles.noteRow}>
              <Icon.Warning size={20} color={theme.wait} />
              <Text style={[type('body'), styles.noteText]}>
                Microphone access is off, so the statement cannot be recorded. You can continue
                with the signature alone and record it later.
              </Text>
            </View>
          </Card>
        ) : (
          <Card style={styles.noticeCard}>
            {voice.isRecording ? (
              <View style={styles.recorder}>
                <View style={styles.recordingRow}>
                  <Icon.Record size={22} color={theme.bad} />
                  <Text style={[type('subheading'), styles.recordingText]}>
                    Recording… {voice.elapsed}s
                  </Text>
                </View>
                <Button
                  label="Stop"
                  icon={Icon.StopRecording}
                  variant="secondary"
                  onPress={() => void voice.stop()}
                />
              </View>
            ) : voice.statement ? (
              <View style={styles.recorder}>
                <View style={styles.recordingRow}>
                  {tooShort ? (
                    <Icon.Warning size={22} color={theme.wait} />
                  ) : (
                    <Icon.Ok size={22} color={theme.good} />
                  )}
                  <Text
                    style={[
                      type('subheading'),
                      styles.recordedText,
                      tooShort && styles.recordedShort,
                    ]}
                  >
                    {tooShort
                      ? `${voice.statement.durationSeconds}s — needs at least ${MIN_VOICE_SECONDS}s`
                      : `Recorded ${voice.statement.durationSeconds}s`}
                  </Text>
                </View>
                <View style={styles.recorderActions}>
                  <Button
                    label="Play"
                    icon={Icon.Play}
                    variant="secondary"
                    onPress={voice.play}
                    style={styles.half}
                  />
                  <Button
                    label="Record again"
                    icon={Icon.Record}
                    variant="secondary"
                    onPress={() => void voice.start()}
                    style={styles.half}
                  />
                </View>
              </View>
            ) : (
              <Button
                label="Start recording"
                icon={Icon.Record}
                onPress={() => void voice.start()}
              />
            )}
          </Card>
        )}
      </Screen>
    );
  }

  /* ─────────────────────────────────────────────────────────── signature */

  if (step === 'signature') {
    const canSave =
      requiredItemsAgreed(entityType, answers) && (Boolean(signatureSvg) || unableToSign);

    return (
      <Screen
        title="Signature"
        onBack={() => setStep(isCooperative ? 'voice' : 'signer')}
        footer={
          <Button label="Save consent" onPress={() => void submit()} disabled={!canSave} />
        }
      >
        <Text style={[type('title'), styles.heading]}>Signature</Text>

        {unableToSign ? (
          <Card tone="wait" style={styles.noticeCard}>
            <View style={styles.noteRow}>
              <Icon.Info size={20} color={theme.wait} />
              <Text style={[type('body'), styles.noteText]}>
                Marked as unable to sign. The consent will be saved with the recorded statement
                and the details entered.
              </Text>
            </View>
          </Card>
        ) : (
          <View style={styles.pad}>
            <SignaturePad
              label={`Ask the ${isCooperative ? 'leader' : 'farmer'} to sign below`}
              onChange={(hasSignature) => {
                if (!hasSignature) setSignatureSvg(null);
              }}
              onCapture={setSignatureSvg}
            />
          </View>
        )}

        <Section title="If they cannot sign">
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: unableToSign }}
            onPress={() => {
              setUnableToSign((v) => !v);
              setSignatureSvg(null);
            }}
            style={({ pressed }) => [styles.toggle, pressed && styles.togglePressed]}
          >
            <Icon.Signature size={20} color={theme.textMuted} />
            <Text style={[type('subheading'), styles.toggleText]}>
              {unableToSign ? 'They can sign after all' : 'They are unable to sign'}
            </Text>
          </Pressable>
        </Section>
      </Screen>
    );
  }

  /* ────────────────────────────────────────────────────────── submitting */

  return (
    <Screen scroll={false} title="Consent">
      <View style={styles.centred}>
        <ActivityIndicator color={theme.actionPrimary} size="large" />
        <Text style={[type('body'), styles.centredBody]}>Saving consent…</Text>
      </View>
    </Screen>
  );
}

/* ────────────────────────────────────────────────────────── the Yes / No */

/**
 * One of the two answers.
 *
 * Both are the same size and the same shape: this is a question, not a form
 * with a recommended answer, and making "Yes" the heavier control would be
 * leading the person being asked. What separates them is the icon and the
 * border — "Yes" carries the brand green, "No" is neutral — and the pressed
 * state is a fill change, so a tap is visibly received.
 */
function Choice({
  tone,
  label,
  icon: Glyph,
  onPress,
  typeFor,
}: {
  tone: 'yes' | 'no';
  label: string;
  icon: (p: { size?: number; color?: string }) => React.ReactNode;
  onPress: () => void;
  typeFor: ReturnType<typeof useResponsive>['type'];
}) {
  const yes = tone === 'yes';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.choice,
        yes ? styles.choiceYes : styles.choiceNo,
        pressed && (yes ? styles.choiceYesPressed : styles.choiceNoPressed),
      ]}
    >
      <Glyph size={28} color={yes ? theme.good : theme.textMuted} />
      <Text style={[typeFor('heading'), styles.choiceText, yes && styles.choiceTextYes]}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  heading: { fontFamily: fontWeights.bold, color: theme.text, marginTop: space.md },
  help: { color: theme.textMuted, marginTop: space.sm },

  noticeCard: { marginTop: space.lg },
  notice: { color: theme.text },

  noteRow: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
  noteText: { flex: 1, color: theme.text },

  /* questions */
  progress: { marginTop: space.md, gap: space.sm },
  progressText: { color: theme.textMuted, fontFamily: fontWeights.medium },
  track: {
    height: 4,
    borderRadius: radius.full,
    backgroundColor: palette.surfaceSunken,
    overflow: 'hidden',
  },
  trackFill: { height: 4, borderRadius: radius.full, backgroundColor: theme.actionPrimary },

  question: { fontFamily: fontWeights.semiBold, color: theme.text, marginTop: space.lg },
  requiredNote: { color: theme.textMuted, marginTop: space.sm },

  choices: { flexDirection: 'row', gap: space.md, marginTop: space.xl },
  choice: {
    flex: 1,
    minHeight: 112,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
  },
  choiceNo: { borderColor: theme.borderStrong, backgroundColor: theme.surface },
  choiceNoPressed: { backgroundColor: palette.surfaceSunken },
  choiceYes: { borderColor: palette.forest200, backgroundColor: theme.goodSoft },
  choiceYesPressed: { backgroundColor: palette.forest100 },
  choiceText: { fontFamily: fontWeights.semiBold, color: theme.text },
  choiceTextYes: { color: palette.forest700 },

  /* signer */
  form: { marginTop: space.lg, gap: space.base },

  /* voice */
  recorder: { gap: space.base },
  recordingRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  recordingText: { color: theme.bad, fontFamily: fontWeights.semiBold },
  recordedText: { flex: 1, color: theme.text, fontFamily: fontWeights.medium },
  recordedShort: { color: theme.wait },
  recorderActions: { flexDirection: 'row', gap: space.sm },
  half: { flex: 1 },

  /* signature */
  pad: { marginTop: space.lg },
  toggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: HIT,
    paddingHorizontal: space.base,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surface,
  },
  togglePressed: { backgroundColor: palette.surfaceSunken },
  toggleText: { flex: 1, color: theme.text, fontFamily: fontWeights.medium },

  /* blocked and submitting */
  centred: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.base,
    paddingHorizontal: space.lg,
  },
  blockedMark: {
    width: 56,
    height: 56,
    borderRadius: radius.full,
    backgroundColor: theme.badSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centredTitle: { fontFamily: fontWeights.bold, color: theme.text, textAlign: 'center' },
  centredBody: { color: theme.textMuted, textAlign: 'center' },
  blockedAction: { marginTop: space.lg, alignSelf: 'stretch', maxWidth: 320 },
});
