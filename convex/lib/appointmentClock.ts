// The isolated E2E wrapper substitutes this adapter only in its temporary deployment.
// Caller-supplied timestamps never control booking admission.
export function appointmentNow() { return Date.now(); }
