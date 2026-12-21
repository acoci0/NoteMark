export type AdminProfile = {
  id: string;
  email: string;
  displayName: string;
  role: string;
};

export type LoginResponse = {
  accessToken: string;
  expiresAt: string;
  admin: AdminProfile;
};

export type DashboardSummary = {
  totalUsers: number;
  activeUsers: number;
  pendingVerifications: number;
  pendingNoteReviews: number;
  approvedNotes: number;
  totalRevenue: number;
  recentActivities: Array<{
    action: string;
    entityType: string;
    entityId: string;
    createdAt: string;
  }>;
};

export type AdminUser = {
  id: string;
  email: string;
  displayName: string;
  role: string;
  status: string;
  verificationCount: number;
  createdAt: string;
};

export type Verification = {
  id: string;
  userId: string;
  userDisplayName: string;
  userEmail: string;
  universityName: string;
  facultyName: string;
  departmentName: string;
  documentIssueDate: string;
  status: string;
  documentBlobPath: string;
  reviewNote?: string | null;
  reviewedAt?: string | null;
  expiresAt?: string | null;
  createdAt: string;
};

export type VerificationDetail = Verification & {
  documentHash: string;
};

export type NoteSubmission = {
  id: string;
  title: string;
  sellerName: string;
  universityName: string;
  departmentName: string;
  courseName: string;
  matchScore: number;
  readabilityScore: number;
  originalityRiskScore: number;
  suggestedMinPrice: number;
  suggestedMaxPrice: number;
  salePrice?: number | null;
  status: string;
  generatedPdfBlobPath?: string | null;
  createdAt: string;
};

export type StudentProfile = {
  id: string;
  email: string;
  displayName: string;
  role: string;
};

export type StudentLoginResponse = {
  accessToken: string;
  expiresAt: string;
  student: StudentProfile;
};

export type StudentVerificationItem = {
  id: string;
  universityName: string;
  facultyName: string;
  departmentName: string;
  status: string;
  documentIssueDate: string;
  reviewNote?: string | null;
  reviewedAt?: string | null;
  expiresAt?: string | null;
  createdAt: string;
};

export type AcademicUniversity = {
  id: string;
  name: string;
};

export type AcademicUnit = {
  id: string;
  universityId: string;
  name: string;
  unitType: string;
};

export type AcademicProgram = {
  id: string;
  academicUnitId: string;
  name: string;
};

export type NoteRequestContentType =
  | "NoteOnly"
  | "DetailedSummary"
  | "StudyQuestions";

export type NoteRequestLifecycleStatus =
  | "Active"
  | "Paused"
  | "Closed";

export type NoteRequestPriority = "Normal" | "Urgent" | "Priority";

export type StudentNoteRequest = {
  id: string;
  universityName: string;
  departmentName: string;
  courseName: string;
  classLevel: number;
  topic: string;
  lessonDateFrom?: string | null;
  lessonDateTo?: string | null;
  contentType: NoteRequestContentType | "Legacy";
  questionCount?: number | null;
  additionalNotes?: string | null;
  suggestedMinPrice: number;
  suggestedMaxPrice: number;
  createdAt: string;
  lifecycleStatus: NoteRequestLifecycleStatus;
  priority?: NoteRequestPriority;
  expiresAt?: string | null;
  expiredAt?: string | null;
  spotlightUntil?: string | null;
};

export type MarketplaceNoteRequest =
  StudentNoteRequest & {
    closesAt?: string | null;
    hasActiveSubmission: boolean;
  };

export type StudentNoteSubmissionCreated = {
  id: string;
  requestId: string;
  title: string;
  status: string;
  createdAt: string;
};

export type StudentNoteSubmission = {
  id: string;
  requestId: string;
  title: string;
  universityName: string;
  departmentName: string;
  courseName: string;
  status: string;
  salePrice?: number | null;
  overallScore?: number | null;
  reviewDecision?: string | null;
  generatedPdfAvailable: boolean;
  pdfGenerationAttemptCount: number;
  pdfGeneratedAt?: string | null;
  pdfGenerationMessage?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
};

export type ReportSummary = {
  totalUsers: number;
  verifiedStudents: number;
  pendingVerifications: number;
  totalSales: number;
  platformRevenue: number;
  openComplaints: number;
};

export type ReportFilterOption = {
  id: string;
  name: string;
};

export type ReportChartPoint = {
  label: string;
  value: number;
};

export type ReportDistribution = {
  name: string;
  count: number;
  percentage: number;
};

export type ReportModerationItem = {
  userEmail: string;
  type: string;
  status: string;
  createdAt: string;
};

export type AdminReports = {
  summary: ReportSummary;
  universityOptions: ReportFilterOption[];
  visits: ReportChartPoint[];
  universityDistribution: ReportDistribution[];
  facultyDistribution: ReportDistribution[];
  recentModeration: ReportModerationItem[];
  generatedAt: string;
};

export type AdminNoteAiReview = {
  isTechnicallyValid: boolean;
  readabilityScore: number;
  courseMatchScore: number;
  departmentMatchScore: number;
  contentCompletenessScore: number;
  originalityAndReliabilityScore: number;
  originalityRiskScore: number;
  overallScore: number;
  confidenceScore: number;
  decision: string;
  summary: string;
  findings: string[];
  detectedCourse?: string | null;
  detectedDepartment?: string | null;
  modelName: string;
  promptVersion: string;
  reviewedAt: string;
};

export type AdminNoteDetail = {
  id: string;
  requestId: string;
  title: string;
  sellerName: string;
  universityName: string;
  departmentName: string;
  courseName: string;
  classLevel: number;
  requestCriteriaJson: string;
  suggestedMinPrice: number;
  suggestedMaxPrice: number;
  salePrice?: number | null;
  status: string;
  reviewNote?: string | null;
  reviewedAt?: string | null;
  generatedPdfAvailable: boolean;
  pdfGenerationAttemptCount: number;
  pdfGenerationError?: string | null;
  pdfGeneratedAt?: string | null;
  pdfGenerationModelName?: string | null;
  pdfConversionPromptVersion?: string | null;
  pdfTemplateVersion?: string | null;
  pdfCompilerName?: string | null;
  aiReview?: AdminNoteAiReview | null;
  createdAt: string;
};

export type StudentRequestProgress = {
  id: string;
  courseName: string;
  topic: string | null;
  lifecycleStatus: NoteRequestLifecycleStatus;
  expiredAt?: string | null;
  uploadedAt: string | null;
  readyAt: string | null;
  stage: "Waiting" | "Reviewing" | "WaitingForReplacement" | "Ready";
};

export type StudentReadyNote = {
  id: string;
  title: string;
  courseName: string;
  topic: string | null;
  contentType: NoteRequestContentType | "Legacy";
  salePrice: number;
  createdAt: string;
  pdfGeneratedAt: string;
};

export type StudentRequestUpdate = {
  id: string;
  requestId: string;
  courseName: string;
  topic: string | null;
  kind: "Uploaded" | "Ready" | "Expired";
  createdAt: string;
};
