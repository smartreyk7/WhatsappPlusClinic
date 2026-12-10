// Labels and colour tones used across the app.

export const TAGS = {
  new: { label: 'New patient', tone: 'indigo' },
  chronic: { label: 'Chronic care', tone: 'violet' },
  prenatal: { label: 'Prenatal', tone: 'rose' },
  kids: { label: 'Under 16', tone: 'amber' },
  senior: { label: '65+', tone: 'sky' },
  followup: { label: 'Follow-up due', tone: 'red' },
  insurance: { label: 'Insurance check', tone: 'teal' },
};

export const CONSENT = {
  opted_in: { label: 'Opted in', tone: 'green' },
  pending: { label: 'Pending', tone: 'amber' },
  opted_out: { label: 'Opted out', tone: 'red' },
};

export const STATUS = {
  booked: { label: 'Unconfirmed', tone: 'gray' },
  confirmed: { label: 'Confirmed', tone: 'green' },
  arrived: { label: 'Waiting', tone: 'amber' },
  in_consult: { label: 'In consult', tone: 'indigo' },
  done: { label: 'Seen', tone: 'gray' },
  no_show: { label: 'No-show', tone: 'red' },
  cancelled: { label: 'Cancelled', tone: 'gray' },
};

export const LABELS = {
  booking: { label: 'Booking', tone: 'indigo' },
  urgent: { label: 'Urgent', tone: 'red' },
  results: { label: 'Results', tone: 'teal' },
  reschedule: { label: 'Reschedule', tone: 'violet' },
  prescription: { label: 'Prescription', tone: 'rose' },
  billing: { label: 'Billing', tone: 'amber' },
  question: { label: 'Question', tone: 'sky' },
};

export const TYPE_MINS = {
  Consultation: 20,
  'Follow-up': 15,
  'Annual check-up': 30,
  'Well-child check': 30,
  Vaccination: 15,
  'Blood test': 15,
  'Skin check': 20,
  Procedure: 30,
  ECG: 20,
  Dressing: 15,
  'BP check': 15,
};
export const TYPES = Object.keys(TYPE_MINS);
// Colour per visit type on the clinician timeline. Saffron stays reserved for "now".
export const TYPE_COLOR = {
  Consultation: 'var(--sky)',
  'Follow-up': 'var(--teal)',
  'Annual check-up': 'var(--primary)',
  'Well-child check': 'var(--clin-3)',
  Vaccination: 'var(--wa)',
  'Blood test': 'var(--violet)',
  'Skin check': 'var(--rose)',
  Procedure: 'var(--red)',
  ECG: 'var(--clin-4)',
  Dressing: 'var(--gray)',
  'BP check': 'var(--clin-1)',
};

export const REASONS = {
  Consultation: ['Persistent cough', 'Lower back pain', 'Headaches', 'Sore throat', 'Fatigue', 'Ear pain', 'Stomach upset', 'Knee pain', 'Rash', 'Fever'],
  'Follow-up': ['Review test results', 'Medication review', 'Blood pressure review', 'Post-treatment check'],
  'Annual check-up': ['Yearly physical'],
  'Well-child check': ['Growth and development check'],
  Vaccination: ['Flu vaccine', 'Tetanus booster', 'Travel vaccines', 'Childhood immunisation', 'COVID-19 booster'],
  'Blood test': ['Fasting bloods', 'HbA1c', 'Cholesterol panel', 'Thyroid panel'],
  'Skin check': ['Mole check', 'Full skin exam'],
  Procedure: ['Mole removal', 'Cryotherapy'],
  ECG: ['Resting ECG'],
  Dressing: ['Wound dressing'],
  'BP check': ['Blood pressure check'],
};

export const SOURCES = {
  whatsapp: { label: 'WhatsApp', color: 'var(--wa)' },
  phone: { label: 'Phone', color: 'var(--sky)' },
  online: { label: 'Online form', color: 'var(--violet)' },
  walk_in: { label: 'Walk-in', color: 'var(--amber)' },
};

export const LANGUAGES = ['English', 'Spanish', 'Portuguese', 'Hindi', 'Arabic', 'French', 'Mandarin'];
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const REMINDER_STATE = {
  sent: { label: 'Sent', tone: 'gray' },
  delivered: { label: 'Delivered', tone: 'gray' },
  read: { label: 'Read', tone: 'sky' },
  confirmed: { label: 'Confirmed', tone: 'green' },
  reschedule: { label: 'Wants to reschedule', tone: 'violet' },
  failed: { label: 'Not delivered', tone: 'red' },
};

export const TEMPLATE_CATEGORY = {
  utility: { label: 'Utility', tone: 'sky' },
  marketing: { label: 'Marketing', tone: 'violet' },
  authentication: { label: 'Authentication', tone: 'teal' },
};

export const TEMPLATE_STATUS = {
  approved: { label: 'Approved', tone: 'green' },
  pending: { label: 'In review', tone: 'amber' },
  rejected: { label: 'Rejected', tone: 'red' },
};

export const BROADCAST_STATUS = {
  draft: { label: 'Draft', tone: 'gray' },
  scheduled: { label: 'Scheduled', tone: 'indigo' },
  sending: { label: 'Sending…', tone: 'amber' },
  sent: { label: 'Sent', tone: 'green' },
};

export const PARAM_LABELS = {
  first_name: 'First name',
  clinician: 'Clinician',
  date: 'Date',
  time: 'Time',
  clinic: 'Clinic name',
  code: 'Code',
  closure_date: 'Closure date',
  custom: 'Text',
};
