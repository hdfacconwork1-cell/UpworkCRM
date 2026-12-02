"use client";

import { useState } from "react";
import { Button, ErrorText, Field, Modal } from "@/components/ui";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { errorMessage, useApiMutation } from "@/lib/session";

export function PinModal({
  user,
  onClose,
}: {
  user: { _id: Id<"users">; name: string };
  onClose: () => void;
}) {
  const setPin = useApiMutation(api.team.setPin);
  const [pin, setPinValue] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!/^\d{6}$/.test(pin)) return setError("PIN must be exactly 6 digits.");
    if (pin !== confirm) return setError("PINs don't match.");
    setBusy(true);
    setError("");
    try {
      await setPin({ userId: user._id, pin });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const pinInput = (value: string, onChange: (v: string) => void) => (
    <input
      className="input font-mono tracking-[0.5em]"
      type="password"
      inputMode="numeric"
      autoComplete="new-password"
      maxLength={6}
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, ""))}
    />
  );

  return (
    <Modal
      open
      title={`Set PIN — ${user.name}`}
      onClose={onClose}
      width="max-w-sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={busy}>
            Save PIN
          </Button>
        </>
      }
    >
      <p className="text-sm text-slate-500">
        Share the PIN with {user.name} privately. Saving signs them out of any
        other open sessions.
      </p>
      <Field label="New 6-digit PIN">{pinInput(pin, setPinValue)}</Field>
      <Field label="Confirm PIN">{pinInput(confirm, setConfirm)}</Field>
      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}
