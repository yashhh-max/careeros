import { z } from 'zod';
import { isSafeHttpUrl } from './url.js';

export { isSafeHttpUrl };

export function createSafeHttpUrlSchema({ allowEmpty }: { allowEmpty: boolean }) {
  return z
    .string()
    .trim()
    .max(1000)
    .refine((value) => (value === '' ? allowEmpty : isSafeHttpUrl(value)), {
      message: 'URL must use http or https protocol',
    });
}

export const SafeHttpUrlSchema = createSafeHttpUrlSchema({ allowEmpty: true });

export const EducationStageSchema = z.enum([
  'Class 10',
  'Class 12 / Intermediate',
  'UG 1st Year',
  'UG 2nd Year',
  'UG 3rd Year',
  'UG Final Year',
  'Graduate / Early-Career',
]);
export type EducationStage = z.infer<typeof EducationStageSchema>;

const StudentProfileFields = {
  name: z.string(),
  stage: EducationStageSchema,
  interests: z.array(z.string()),
  strengths: z.array(z.string()),
  currentSkills: z.array(z.string()),
  aspirations: z.string(),
  dailyMinutes: z.number().int().min(10).max(600),
  learningStyle: z.enum(['Hands-on Projects', 'Structured Courses', 'Reading & Docs', 'Mixed']),
  selectedCareer: z.string(),
  summaryBio: z.string(),
};

export const StudentProfileSchema = z.object({
  name: StudentProfileFields.name.default('Student'),
  stage: StudentProfileFields.stage.default('UG 2nd Year'),
  interests: StudentProfileFields.interests.default([]),
  strengths: StudentProfileFields.strengths.default([]),
  currentSkills: StudentProfileFields.currentSkills.default([]),
  aspirations: StudentProfileFields.aspirations.default(''),
  dailyMinutes: StudentProfileFields.dailyMinutes.default(90),
  learningStyle: StudentProfileFields.learningStyle.default('Mixed'),
  selectedCareer: StudentProfileFields.selectedCareer.default(''),
  summaryBio: StudentProfileFields.summaryBio.default(''),
});

export const StudentProfilePatchSchema = z.object(StudentProfileFields).partial();
export type StudentProfile = z.infer<typeof StudentProfileSchema>;

export interface CareerRecommendation {
  id: string;
  title: string;
  suitability: string;
  matchingInterests: string[];
  requiredQualifications: string[];
  essentialSkills: string[];
  challenges: string[];
  firstSteps: string[];
  alternativePaths: string[];
}

export interface RoadmapMilestone {
  id: string;
  title: string;
  horizon: 'Short-Term' | 'Medium-Term' | 'Long-Term';
  description: string;
  prerequisites: string[];
  skillsGained: string[];
  completed: boolean;
}

export interface LearningTask {
  id: string;
  title: string;
  skill: string;
  estimatedMinutes: number;
  resourceTitle: string;
  resourceUrl: string;
  completed: boolean;
}

export interface ProjectItem {
  id: string;
  title: string;
  difficulty: 'Beginner' | 'Intermediate' | 'Advanced';
  techStack: string[];
  objectives: string[];
  milestones: { id: string; title: string; done: boolean }[];
  estimatedHours: number;
  status: 'Suggested' | 'In Progress' | 'Completed';
  githubUrl?: string;
}

export interface OpportunityItem {
  id: string;
  title: string;
  category: 'Hackathon' | 'Fellowship' | 'Scholarship' | 'Workshop' | 'Competition' | 'Internship';
  organizer: string;
  deadline: string;
  eligibility: string;
  relevanceReason: string;
  sourceUrl: string;
  verifiedStatus: 'Curated Verified Source' | 'User-Submitted Analysis';
  bookmarked: boolean;
}

export type ApplicationStatus = 'Saved' | 'Preparing' | 'Applied' | 'Interview' | 'Offer' | 'Rejected';

export interface JobApplication {
  id: string;
  role: string;
  company: string;
  url?: string;
  matchingSkills: string[];
  missingSkills: string[];
  prepSteps: string[];
  status: ApplicationStatus;
  updatedAt: string;
}

export interface WeeklyPlanItem {
  id: string;
  day: string;
  focus: string;
  minutes: number;
  module: 'Learning' | 'Projects' | 'Roadmap' | 'Applications';
  completed: boolean;
}

export const LEGACY_SESSION_GENERATION = 'legacy';

export interface StudentMemory {
  sessionId: string;
  revision: number;
  generation?: string;
  profile: StudentProfile;
  recommendations: CareerRecommendation[];
  roadmap: RoadmapMilestone[];
  targetSkills: string[];
  learningTasks: LearningTask[];
  projects: ProjectItem[];
  opportunities: OpportunityItem[];
  resumeDraft: string;
  applications: JobApplication[];
  weeklyPlan: WeeklyPlanItem[];
  recentInteractions: { role: 'user' | 'supervisor'; text: string; timestamp: string }[];
  updatedAt: string;
}

export function createEmptyMemory(
  sessionId: string,
  generation: string = LEGACY_SESSION_GENERATION
): StudentMemory {
  return {
    sessionId,
    revision: 0,
    generation,
    profile: StudentProfileSchema.parse({}),
    recommendations: [],
    roadmap: [],
    targetSkills: [],
    learningTasks: [],
    projects: [],
    opportunities: [
      {
        id: 'opp-gsoc',
        title: 'Google Summer of Code (GSoC)',
        category: 'Fellowship',
        organizer: 'Google Open Source',
        deadline: 'Annual (March–April)',
        eligibility: 'University students & open-source beginners (18+)',
        relevanceReason: 'Builds real-world open-source engineering credentials.',
        sourceUrl: 'https://summerofcode.withgoogle.com/',
        verifiedStatus: 'Curated Verified Source',
        bookmarked: false,
      },
      {
        id: 'opp-sih',
        title: 'Smart India Hackathon (SIH)',
        category: 'Hackathon',
        organizer: 'Ministry of Education, India',
        deadline: 'Annual (Aug–Sep)',
        eligibility: 'Indian college students',
        relevanceReason: 'National-scale problem solving & team showcase.',
        sourceUrl: 'https://www.sih.gov.in/',
        verifiedStatus: 'Curated Verified Source',
        bookmarked: false,
      },
      {
        id: 'opp-mlh',
        title: 'Major League Hacking (MLH) Season',
        category: 'Hackathon',
        organizer: 'MLH',
        deadline: 'Rolling Weekend Events',
        eligibility: 'Students globally',
        relevanceReason: 'Fast portfolio building & mentor feedback.',
        sourceUrl: 'https://mlh.io/seasons/2026/events',
        verifiedStatus: 'Curated Verified Source',
        bookmarked: false,
      },
    ],
    resumeDraft: '',
    applications: [],
    weeklyPlan: [],
    recentInteractions: [],
    updatedAt: new Date().toISOString(),
  };
}
