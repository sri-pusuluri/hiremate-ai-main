import { useState, useEffect } from 'react';
import { Job } from '@/types/hiresort';
import { supabase } from '@/integrations/supabase/client';
import { useAuth, DEFAULT_ZOOL_CLIENT } from '@/hooks/useAuth';
import { getAppBaseUrl } from '@/lib/app-url';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { AIBadge } from '@/components/ui/ai-badges';
import { JobDescriptionModal } from './JobDescriptionModal';
import { JobEmbedModal } from '@/components/ats/JobEmbedModal';
import { CreateJobModal } from '@/components/ats/CreateJobModal';
import { useToast } from '@/hooks/use-toast';
import samplePayload from '../../../samples/ats_import_payload.json';
import { logAuditEvent } from '@/lib/audit-logger';
import { evaluateResumeDeterministically } from '@/lib/ai-screening';
import { 
  Briefcase, 
  MapPin, 
  Users, 
  Calendar,
  ChevronRight,
  Sparkles,
  Clock,
  CheckCircle2,
  FileText,
  RefreshCw,
  Loader2,
  Code2,
  Plus,
  Globe,
  EyeOff,
  Trash2,
  Building2,
  Pencil,
  Copy,
  ExternalLink,
  User,
  UserCheck,
  GraduationCap,
  Check
} from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { cn } from '@/lib/utils';

interface JobDashboardProps {
  onSelectJob: (job: Job) => void;
  onEnableHireSort: (job: Job) => void;
}

export function JobDashboard({ onSelectJob, onEnableHireSort }: JobDashboardProps) {
  const { client, clientId, user, role } = useAuth();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedJobForJD, setSelectedJobForJD] = useState<Job | null>(null);
  const [showJDModal, setShowJDModal] = useState(false);
  const [selectedJobForEmbed, setSelectedJobForEmbed] = useState<Job | null>(null);
  const [showEmbedModal, setShowEmbedModal] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [jobToEdit, setJobToEdit] = useState<Job | null>(null);
  const [jobToDelete, setJobToDelete] = useState<Job | null>(null);
  const [deletingJob, setDeletingJob] = useState(false);
  const [importingSample, setImportingSample] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const { toast } = useToast();

  const handleDeleteJob = async () => {
    if (!jobToDelete) return;
    setDeletingJob(true);
    try {
      // 1. Delete associated candidates first
      await supabase.from('candidates').delete().eq('job_id', jobToDelete.id);

      // 2. Delete the job from Supabase
      const { error } = await supabase.from('jobs').delete().eq('id', jobToDelete.id);
      if (error) throw error;

      // 3. Clear from mock localStorage if present
      try {
        const rawMock = localStorage.getItem('hiremate_mock_jobs');
        if (rawMock) {
          const parsed = JSON.parse(rawMock);
          const cleaned = parsed.filter((j: any) => j.id !== jobToDelete.id);
          localStorage.setItem('hiremate_mock_jobs', JSON.stringify(cleaned));
        }
      } catch (e) {}

      // 4. Update state
      setJobs(prev => prev.filter(j => j.id !== jobToDelete.id));

      // Audit log job deletion
      logAuditEvent({
        clientId: (jobToDelete as any).client_id || client?.id || 'hiresort-platform-hq',
        clientName: client?.name || 'Workspace',
        userId: user?.id,
        userEmail: user?.email || 'admin@hiresort.ai',
        userRole: role || 'admin',
        action: 'DELETE_JOB',
        resourceType: 'job',
        resourceId: jobToDelete.id,
        details: { title: jobToDelete.title, department: jobToDelete.department }
      }).catch(() => {});

      toast({
        title: 'Job Deleted',
        description: `"${jobToDelete.title || 'Job'}" has been permanently removed.`,
      });
      setJobToDelete(null);
    } catch (err: any) {
      console.error('Delete job error:', err);
      toast({
        title: 'Failed to Delete Job',
        description: err.message || 'Could not delete the job.',
        variant: 'destructive',
      });
    } finally {
      setDeletingJob(false);
    }
  };

  const seedDefaultJobsIfEmpty = async () => {
    try {
      const firstThreeJobs = samplePayload.jobs.slice(0, 3);
      for (const job of firstThreeJobs) {
        await supabase
          .from('jobs')
          .upsert({
            id: job.id,
            title: job.title,
            department: job.department,
            location: job.location,
            type: job.type,
            salary: job.salary,
            description: job.description,
            requirements: job.requirements || [],
            responsibilities: job.responsibilities || [],
            nice_to_have: (job as any).niceToHave || (job as any).nice_to_have || [],
            hire_sort_enabled: true,
            ai_processing_status: 'complete',
            last_ranked_at: new Date().toISOString(),
            client_id: DEFAULT_ZOOL_CLIENT.id
          });
      }

      const firstThreeCandidates = samplePayload.candidates.filter(c => 
        c.job_id === '11111111-1111-1111-1111-111111111111' ||
        c.job_id === '22222222-2222-2222-2222-222222222222' ||
        c.job_id === '33333333-3333-3333-3333-333333333333'
      );

      for (const cand of firstThreeCandidates) {
        const targetJobPayload = samplePayload.jobs.find(j => j.id === cand.job_id);
        const evalResult = evaluateResumeDeterministically({
          candidateName: cand.full_name,
          resumeText: cand.resume_text || '',
          job: {
            title: targetJobPayload?.title || 'Software Engineer',
            description: targetJobPayload?.description || '',
            requirements: targetJobPayload?.requirements || [],
            responsibilities: targetJobPayload?.responsibilities || []
          }
        });

        await supabase
          .from('candidates')
          .upsert({
            job_id: cand.job_id,
            full_name: cand.full_name,
            email: cand.email,
            experience: evalResult.experience || cand.experience || 0,
            ai_score: evalResult.isUnprocessed ? null : evalResult.score,
            cosine_similarity: evalResult.isUnprocessed ? null : evalResult.similarity,
            resume_text: cand.resume_text,
            skills: evalResult.matchedSkills,
            matched_skills: evalResult.matchedSkills,
            missing_skills: evalResult.missingSkills,
            client_id: DEFAULT_ZOOL_CLIENT.id,
            predictive_insights: {
              interviewPassProb: evalResult.interviewPassProb,
              offerAcceptanceProb: evalResult.offerAcceptanceProb,
              onboardingSuccessProb: evalResult.onboardingSuccessProb,
              retentionRisk: evalResult.retentionRisk,
              retentionRiskFactor: evalResult.retentionRiskFactor,
              timeToJoinEstimate: evalResult.timeToJoinEstimate,
              assessment: evalResult.assessment,
              evaluatedAt: new Date().toISOString()
            }
          });
      }
    } catch (err) {
      console.error("Auto-seeding default jobs failed:", err);
    }
  };

  useEffect(() => {
    async function fetchJobs() {
      try {
        setLoading(true);
        let query = supabase.from('jobs').select('*');
        if (clientId && clientId !== 'hiresort-platform-hq') {
          query = query.eq('client_id', clientId);
        }
        let { data: jobData } = await query;
        
        // Auto-seed default jobs ONLY if on default Zool tenant and it has 0 jobs
        if ((!jobData || jobData.length === 0) && clientId === DEFAULT_ZOOL_CLIENT.id) {
          await seedDefaultJobsIfEmpty();
          const { data: reloaded } = await supabase.from('jobs').select('*').eq('client_id', clientId);
          jobData = reloaded;
        }

        // Auto-cleanup existing duplicates in the background
        const { data: allCands } = await supabase.from('candidates').select('id, email, job_id');
        if (allCands) {
          const seen = new Set();
          const toDelete = [];
          for (const c of allCands) {
            const key = `${c.email}-${c.job_id}`;
            if (seen.has(key)) {
              toDelete.push(c.id);
            } else {
              seen.add(key);
            }
          }
          if (toDelete.length > 0) {
            console.log(`Cleaning up ${toDelete.length} duplicate candidates...`);
            for (let i = 0; i < toDelete.length; i += 50) {
               await supabase.from('candidates').delete().in('id', toDelete.slice(i, i + 50));
            }
          }
        }

        const { data: candData } = await supabase.from('candidates').select('job_id');

        let profilesMap = new Map<string, any>();
        try {
          const { data: profilesData } = await supabase.from('profiles').select('id, full_name, email');
          if (profilesData) {
            profilesData.forEach((p: any) => profilesMap.set(p.id, p));
          }
        } catch (e) {
          console.warn('Could not fetch profiles for job creator lookup:', e);
        }

        if (jobData && jobData.length > 0) {
          // Clean up any phantom/empty jobs from mock localStorage cache
          try {
            const rawMock = localStorage.getItem('hiremate_mock_jobs');
            if (rawMock) {
              const parsed = JSON.parse(rawMock);
              const cleaned = parsed.filter((j: any) => j.title && j.title.trim().length > 0);
              if (cleaned.length !== parsed.length) {
                localStorage.setItem('hiremate_mock_jobs', JSON.stringify(cleaned));
              }
            }
          } catch (e) {}

          const mappedJobs = jobData
            .filter((j: any) => j.title && j.title.trim().length > 0)
            .map((j: any) => {
              const count = candData ? candData.filter((c: any) => c.job_id === j.id).length : 0;
              const isExpired = j.expires_at ? new Date(j.expires_at) < new Date() : false;
              const resolvedStatus = isExpired ? 'inactive' : (j.status || 'active');

              if (isExpired && j.status !== 'inactive') {
                supabase.from('jobs').update({ status: 'inactive' }).eq('id', j.id).then();
              }

              const creator = j.created_by ? profilesMap.get(j.created_by) : null;
              const creatorName = creator?.full_name || (creator?.email ? creator.email.split('@')[0] : (j.created_by ? 'Team Member' : 'Admin'));
              const creatorEmail = creator?.email || null;

              return {
                id: j.id,
                title: j.title,
                department: j.department || 'Engineering',
                location: j.location || 'Remote',
                type: j.type || 'full-time',
                experienceLevel: j.experience_level || undefined,
                salary: j.salary,
                description: j.description || '',
                responsibilities: j.responsibilities || [],
                requirements: j.requirements || [],
                niceToHave: j.nice_to_have || j.niceToHave || [],
                hireSortEnabled: j.hire_sort_enabled ?? j.hireSortEnabled,
                aiProcessingStatus: j.ai_processing_status || j.aiProcessingStatus,
                lastRankedAt: j.last_ranked_at || j.lastRankedAt,
                candidateCount: count,
                isPublic: j.is_public !== undefined && j.is_public !== null 
                  ? Boolean(j.is_public) 
                  : (j.isPublic !== undefined && j.isPublic !== null ? Boolean(j.isPublic) : true),
                slug: j.slug,
                status: resolvedStatus,
                expiresAt: j.expires_at || undefined,
                customQuestions: j.custom_questions || [],
                postedDate: j.created_at ? new Date(j.created_at).toISOString().split('T')[0] : new Date().toISOString().split('T')[0],
                createdBy: j.created_by || null,
                creatorName: creatorName,
                creatorEmail: creatorEmail,
              };
            });
          setJobs(mappedJobs);
        } else {
          setJobs([]);
        }
      } catch (err) {
        console.error("Failed fetching jobs:", err);
      } finally {
        setLoading(false);
      }
    }

    fetchJobs();
  }, [clientId]);

  const handleViewJD = (job: Job) => {
    setSelectedJobForJD(job);
    setShowJDModal(true);
  };

  const handleToggleJobStatus = async (job: Job) => {
    const isCurrentlyActive = job.status === 'active' || job.status === 'published' || !job.status;
    const nextStatus = isCurrentlyActive ? 'inactive' : 'active';

    // If reactivating an expired job, extend expiry by 30 days
    const isExpired = job.expiresAt ? new Date(job.expiresAt) < new Date() : false;
    const nextExpiresAt = (!isCurrentlyActive && isExpired)
      ? new Date(Date.now() + 30 * 86400000).toISOString()
      : job.expiresAt;

    try {
      const { error } = await supabase
        .from('jobs')
        .update({
          status: nextStatus,
          expires_at: nextExpiresAt || null,
        })
        .eq('id', job.id);

      if (error) throw error;

      setJobs(prev => prev.map(j => {
        if (j.id === job.id) {
          return {
            ...j,
            status: nextStatus,
            expiresAt: nextExpiresAt,
          };
        }
        return j;
      }));

      toast({
        title: nextStatus === 'active' 
          ? (isExpired ? '🟢 Job Posting Reactivated (+30 Days)' : '🟢 Job Posting Activated') 
          : '🔴 Job Marked Inactive',
        description: nextStatus === 'active'
          ? (isExpired 
              ? `"${job.title}" has been reactivated and expiry extended to ${new Date(nextExpiresAt!).toLocaleDateString()}.`
              : `"${job.title}" is now active and published for applications.`)
          : `"${job.title}" is now inactive. Candidate applications are closed.`,
      });
    } catch (err: any) {
      toast({
        title: 'Status Update Failed',
        description: err.message,
        variant: 'destructive',
      });
    }
  };

  const handleActivateAllUnexpired = async () => {
    const unexpiredInactive = jobs.filter(j => 
      (j.status === 'inactive' || j.status === 'closed') && 
      !(j.expiresAt && new Date(j.expiresAt) < new Date())
    );
    if (unexpiredInactive.length === 0) return;

    try {
      const ids = unexpiredInactive.map(j => j.id);
      const { error } = await supabase
        .from('jobs')
        .update({ status: 'active' })
        .in('id', ids);

      if (error) throw error;

      setJobs(prev => prev.map(j => ids.includes(j.id) ? { ...j, status: 'active' } : j));
      toast({
        title: '🟢 Postings Activated',
        description: `Successfully activated ${unexpiredInactive.length} job ${unexpiredInactive.length === 1 ? 'posting' : 'postings'}.`,
      });
    } catch (err: any) {
      toast({
        title: 'Activation Failed',
        description: err.message,
        variant: 'destructive',
      });
    }
  };

  const handleTogglePublishStatus = async (job: Job) => {
    const nextPublish = !job.isPublic;
    try {
      const { error } = await supabase
        .from('jobs')
        .update({
          is_public: nextPublish,
        } as any)
        .eq('id', job.id);

      if (error) {
        console.warn('Supabase publish status update error:', error);
      }

      setJobs(prev => prev.map(j => {
        if (j.id === job.id) {
          return {
            ...j,
            isPublic: nextPublish,
          };
        }
        return j;
      }));

      // Also update mock cache if present
      try {
        const rawMock = localStorage.getItem('hiremate_mock_jobs');
        if (rawMock) {
          const parsed = JSON.parse(rawMock);
          const updated = parsed.map((m: any) => m.id === job.id ? { ...m, is_public: nextPublish, isPublic: nextPublish } : m);
          localStorage.setItem('hiremate_mock_jobs', JSON.stringify(updated));
        }
      } catch (e) {}

      // Audit log publish status change
      logAuditEvent({
        clientId: (job as any).client_id || client?.id || 'hiresort-platform-hq',
        clientName: client?.name || 'Workspace',
        userId: user?.id,
        userEmail: user?.email || 'admin@hiresort.ai',
        userRole: role || 'admin',
        action: nextPublish ? 'PUBLISH_JOB' : 'UNPUBLISH_JOB',
        resourceType: 'job',
        resourceId: job.id,
        details: { title: job.title, is_public: nextPublish }
      }).catch(() => {});

      toast({
        title: nextPublish ? '🌐 Job Published' : '🔒 Job Unpublished',
        description: nextPublish
          ? `"${job.title}" is now published on the public careers portal.`
          : `"${job.title}" is now unpublished (internal only).`,
      });
    } catch (err: any) {
      toast({
        title: 'Publish Status Update Failed',
        description: err.message || 'Could not update job publish status.',
        variant: 'destructive',
      });
    }
  };

  const handleImportSample = async () => {
    setImportingSample(true);
    setLoading(true);
    try {
      // Generate unique UUIDs per workspace if importing into a custom tenant
      const isDefaultTenant = !clientId || clientId === DEFAULT_ZOOL_CLIENT.id;
      const idMap = new Map<string, string>();

      const rawJobs = samplePayload.jobs.slice(3);
      const importedJobs = rawJobs.map(job => {
        const targetId = isDefaultTenant ? job.id : crypto.randomUUID();
        idMap.set(job.id, targetId);
        return { ...job, id: targetId };
      });

      const rawCandidates = samplePayload.candidates.filter(c => 
        c.job_id === 'e98c56c2-0731-482a-bc91-236b2f42a11b' ||
        c.job_id === 'f87b45b1-0620-471a-ab80-125a1e31a00a'
      );
      const importedCandidates = rawCandidates.map(c => ({
        ...c,
        job_id: idMap.get(c.job_id) || c.job_id
      }));

      // 1. Ingest Jobs
      for (const job of importedJobs) {
        const { error: jobError } = await supabase
          .from('jobs')
          .upsert({
            id: job.id,
            title: job.title,
            department: job.department,
            location: job.location,
            type: job.type,
            salary: job.salary,
            description: job.description,
            requirements: job.requirements || [],
            responsibilities: job.responsibilities || [],
            nice_to_have: (job as any).niceToHave || (job as any).nice_to_have || [],
            hire_sort_enabled: false,
            ai_processing_status: 'pending',
            client_id: clientId || DEFAULT_ZOOL_CLIENT.id
          });

        if (jobError) throw jobError;
      }

      // 2. Ingest Candidates
      for (const cand of importedCandidates) {
        // Check for existing candidate to prevent duplicates
        const { data: existingCand } = await supabase
          .from('candidates')
          .select('id')
          .eq('email', cand.email)
          .eq('job_id', cand.job_id)
          .maybeSingle();

        let candData = existingCand;

        if (!existingCand) {
          const { data: newCand, error: dbError } = await supabase
            .from('candidates')
            .insert({
              job_id: cand.job_id,
              full_name: cand.full_name,
              email: cand.email,
              experience: cand.experience || 0,
              ai_score: 'medium',
              client_id: clientId || DEFAULT_ZOOL_CLIENT.id
            })
            .select()
            .single();

          if (dbError) throw dbError;
          candData = newCand;
        }

        if (candData) {
          // Trigger Edge Function (non-blocking)
          supabase.functions.invoke('ingest-resume', {
            body: {
              candidateId: candData.id,
              resumeText: cand.resume_text,
              jobId: cand.job_id
            }
          }).catch(e => console.warn("Failed invoking edge function:", e));
        }
      }

      toast({
        title: "Sample Imported Successfully",
        description: `Imported ${importedJobs.length} Jobs and ${importedCandidates.length} Candidates to Supabase.`
      });

      // Reload jobs for current tenant
      let reloadQuery = supabase.from('jobs').select('*');
      if (clientId) {
        reloadQuery = reloadQuery.eq('client_id', clientId);
      }
      const { data: jobData } = await reloadQuery;
      const { data: candData } = await supabase.from('candidates').select('job_id');
      
      if (jobData && jobData.length > 0) {
        const mappedJobs = jobData.map((j: any) => {
          const count = candData ? candData.filter((c: any) => c.job_id === j.id).length : 0;
          return {
            id: j.id,
            title: j.title,
            department: j.department,
            location: j.location,
            type: j.type,
            salary: j.salary,
            description: j.description,
            responsibilities: j.responsibilities || [],
            requirements: j.requirements || [],
            niceToHave: j.nice_to_have || [],
            hireSortEnabled: j.hire_sort_enabled,
            aiProcessingStatus: j.ai_processing_status,
            lastRankedAt: j.last_ranked_at,
            candidateCount: count,
            customQuestions: j.custom_questions || []
          };
        });
        setJobs(mappedJobs);
      } else {
        setJobs([]);
      }
    } catch (err: any) {
      console.error("Import sample failed:", err);
      toast({
        title: "Import Failed",
        description: err.message || "Failed to import sample jobs",
        variant: "destructive",
      });
    } finally {
      setImportingSample(false);
      setLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[500px]">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="w-8 h-8 animate-spin text-primary" />
          <p className="text-muted-foreground animate-pulse text-sm">Loading active jobs...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-5 animate-fade-in">
      {/* Public Careers Portal Quick Bar at Top */}
      <div className="mb-3.5 p-3 sm:p-3.5 rounded-xl border border-border bg-card/60 shadow-xs flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
            <Globe className="w-4.5 h-4.5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-semibold text-foreground">Careers Portal URL:</span>
              <span className="text-xs font-mono bg-muted/80 text-primary px-2.5 py-0.5 rounded border border-border/80 select-all font-semibold">
                {getAppBaseUrl()}/careers/{client?.slug || 'zool'}
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              Live candidate career portal for {client?.name || 'this workspace'}. Share this link with applicants or embed on your website.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              navigator.clipboard.writeText(`${getAppBaseUrl()}/careers/${client?.slug || 'zool'}`);
              toast({
                title: 'Portal Link Copied',
                description: `Copied ${getAppBaseUrl()}/careers/${client?.slug || 'zool'} to clipboard.`,
              });
            }}
            className="h-8 text-xs gap-1.5"
          >
            <Copy className="w-3.5 h-3.5" />
            Copy Portal Link
          </Button>

          <a
            href={`/careers/${client?.slug || 'zool'}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium rounded-md border border-border bg-background hover:bg-muted text-foreground transition-colors shadow-2xs"
          >
            <ExternalLink className="w-3.5 h-3.5 text-muted-foreground" />
            Open Careers Portal
          </a>
        </div>
      </div>

      {/* Toolbar: Filter Tabs on the left, Sync & Post buttons on the right */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 mb-4">
        {/* Status Filter Tabs */}
        <div className="flex items-center gap-1 bg-muted/50 p-1 rounded-lg border border-border/60">
          <Button
            variant={statusFilter === 'all' ? 'secondary' : 'ghost'}
            size="sm"
            onClick={() => setStatusFilter('all')}
            className="text-xs h-7 px-3 font-medium"
          >
            All Postings ({jobs.length})
          </Button>
          <Button
            variant={statusFilter === 'active' ? 'secondary' : 'ghost'}
            size="sm"
            onClick={() => setStatusFilter('active')}
            className="text-xs h-7 px-3 font-medium text-emerald-600 dark:text-emerald-400"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 mr-1.5" />
            Active ({jobs.filter(j => (j.status === 'active' || j.status === 'published' || !j.status) && !(j.expiresAt && new Date(j.expiresAt) < new Date())).length})
          </Button>
          <Button
            variant={statusFilter === 'inactive' ? 'secondary' : 'ghost'}
            size="sm"
            onClick={() => setStatusFilter('inactive')}
            className="text-xs h-7 px-3 font-medium text-rose-600 dark:text-rose-400"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-rose-500 mr-1.5" />
            Inactive / Expired ({jobs.filter(j => j.status === 'inactive' || j.status === 'closed' || (j.expiresAt && new Date(j.expiresAt) < new Date())).length})
          </Button>
        </div>

        {/* Actions & Metrics on the right */}
        <div className="flex items-center gap-2.5 w-full sm:w-auto justify-between sm:justify-end">
          <p className="text-xs text-muted-foreground hidden md:block mr-1">
            {jobs.length} {jobs.length === 1 ? 'position' : 'positions'} • {jobs.reduce((acc, j) => acc + (j.candidateCount || 0), 0)} candidates in pipeline
          </p>
          <Button 
            variant="outline" 
            size="sm"
            onClick={handleImportSample} 
            disabled={importingSample}
            className="h-8 text-xs gap-1.5"
          >
            {importingSample ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Syncing ATS...
              </>
            ) : (
              <>
                <RefreshCw className="w-3.5 h-3.5" />
                Sync with ATS
              </>
            )}
          </Button>

          <Button 
            size="sm"
            onClick={() => setShowCreateModal(true)}
            className="h-8 text-xs gap-1.5 shadow-xs"
          >
            <Plus className="w-3.5 h-3.5" />
            Post New Job
          </Button>
        </div>
      </div>

      {/* Notice Banner: Inactive postings that have future expiry dates (e.g., extended to 2027) */}
      {statusFilter !== 'active' && jobs.some(j => (j.status === 'inactive' || j.status === 'closed') && !(j.expiresAt && new Date(j.expiresAt) < new Date())) && (
        <div className="mb-3.5 bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-800 rounded-lg p-3 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs shadow-2xs">
          <div className="flex items-center gap-2.5 text-emerald-900 dark:text-emerald-200">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>
              <strong>Extended expiry date detected:</strong> You have postings with future expiry dates (e.g. 2027) currently marked inactive. Click to activate and publish them.
            </span>
          </div>
          <Button
            size="sm"
            onClick={handleActivateAllUnexpired}
            className="h-7 text-xs bg-emerald-600 hover:bg-emerald-700 text-white shrink-0 font-medium px-3 shadow-xs cursor-pointer gap-1.5"
          >
            <Check className="w-3.5 h-3.5" />
            <span>Activate All Extended Postings</span>
          </Button>
        </div>
      )}

      {/* Jobs Grid / Empty State */}
      {jobs.length === 0 ? (
        <div className="text-center py-16 bg-card rounded-lg border border-dashed border-border p-8">
          <Briefcase className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg font-medium text-foreground mb-1">No Active Jobs for {client?.name || 'this Workspace'}</h3>
          <p className="text-sm text-muted-foreground mb-4 max-w-sm mx-auto">
            This workspace is brand new. Post a new custom job opening with ATS screening questions, or import sample data to get started.
          </p>
          <div className="flex items-center justify-center gap-3">
            <Button 
              onClick={() => setShowCreateModal(true)}
              className="gap-2"
            >
              <Plus className="w-4 h-4" />
              Post First Job
            </Button>
            <Button 
              variant="outline"
              onClick={handleImportSample} 
              disabled={importingSample}
            >
              {importingSample ? "Importing sample..." : "Import Sample Webhook Data"}
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid gap-3">
          {jobs
            .filter(j => {
              const isExp = j.expiresAt ? new Date(j.expiresAt) < new Date() : false;
              const isAct = (j.status === 'active' || j.status === 'published' || !j.status) && !isExp;
              if (statusFilter === 'active') return isAct;
              if (statusFilter === 'inactive') return !isAct;
              return true;
            })
            .map((job) => (
              <JobCard 
                key={job.id} 
                job={job} 
                onSelect={() => onSelectJob(job)}
                onEnableHireSort={() => onEnableHireSort(job)}
                onViewJD={() => handleViewJD(job)}
                onToggleStatus={() => handleToggleJobStatus(job)}
                onTogglePublish={() => handleTogglePublishStatus(job)}
                onEmbed={() => {
                  setSelectedJobForEmbed(job);
                  setShowEmbedModal(true);
                }}
                onEdit={() => setJobToEdit(job)}
                onDelete={() => setJobToDelete(job)}
              />
            ))}
        </div>
      )}

      {/* JD Modal */}
      <JobDescriptionModal 
        job={selectedJobForJD}
        open={showJDModal}
        onOpenChange={setShowJDModal}
      />

      {/* Embed / Share Modal */}
      <JobEmbedModal
        job={selectedJobForEmbed}
        open={showEmbedModal}
        onOpenChange={setShowEmbedModal}
        onJobUpdated={(updated) => {
          setJobs(prev => prev.map(j => j.id === updated.id ? updated : j));
        }}
      />

      {/* Create / Edit Job Modal */}
      <CreateJobModal
        open={showCreateModal || !!jobToEdit}
        onOpenChange={(open) => {
          if (!open) {
            setShowCreateModal(false);
            setJobToEdit(null);
          }
        }}
        jobToEdit={jobToEdit}
        onJobCreated={(newJob) => {
          setJobs(prev => [newJob, ...prev]);
        }}
        onJobUpdated={(updatedJob) => {
          setJobs(prev => prev.map(j => j.id === updatedJob.id ? updatedJob : j));
        }}
      />

      {/* Delete Job Confirmation Dialog */}
      <AlertDialog open={!!jobToDelete} onOpenChange={(open) => !open && setJobToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-destructive">
              <Trash2 className="w-5 h-5" />
              Delete Job Posting?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete <strong>"{jobToDelete?.title || 'this role'}"</strong>? This will permanently remove the job posting, its public careers listing, and all associated candidate records.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingJob}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteJob}
              disabled={deletingJob}
              className="bg-destructive hover:bg-destructive/90 text-destructive-foreground"
            >
              {deletingJob ? 'Deleting...' : 'Delete Job'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

interface JobCardProps {
  job: Job;
  onSelect: () => void;
  onEnableHireSort: () => void;
  onViewJD: () => void;
  onEmbed: () => void;
  onDelete: () => void;
  onToggleStatus: () => void;
  onTogglePublish: () => void;
  onEdit: () => void;
}

function JobCard({ job, onSelect, onEnableHireSort, onViewJD, onEmbed, onDelete, onToggleStatus, onTogglePublish, onEdit }: JobCardProps) {
  const isExpired = job.expiresAt ? new Date(job.expiresAt) < new Date() : false;
  const isActive = (job.status === 'active' || job.status === 'published' || !job.status) && !isExpired;

  const formatRankedDate = (dateStr?: string) => {
    if (!dateStr) return '';
    try {
      const d = new Date(dateStr);
      if (isNaN(d.getTime())) return dateStr;
      return d.toLocaleDateString(undefined, { 
        month: 'short', 
        day: 'numeric', 
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit'
      });
    } catch (e) {
      return dateStr;
    }
  };

  const getAIStatusDisplay = () => {
    if (!job.hireSortEnabled) {
      return (
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Sparkles className="w-3.5 h-3.5 opacity-40" />
          <span>HireSort AI disabled</span>
        </div>
      );
    }
    
    switch (job.aiProcessingStatus) {
      case 'processing':
        return (
          <div className="flex items-center gap-2 text-xs">
            <div className="flex items-center gap-1.5 text-ai-accent">
              <Clock className="w-3.5 h-3.5 animate-pulse-soft" />
              <span className="font-medium">Screening in progress...</span>
            </div>
            <div className="w-20 h-1.5 bg-ai-surface rounded-full overflow-hidden border border-ai-accent/20">
              <div 
                className="h-full bg-ai-accent rounded-full transition-all duration-500"
                style={{ width: `${job.aiProcessingProgress || 0}%` }}
              />
            </div>
            <span className="text-muted-foreground font-mono">{job.aiProcessingProgress}%</span>
          </div>
        );
      case 'complete':
        return (
          <div className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 text-xs font-medium">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
            <span>Ranked</span>
            {job.lastRankedAt && (
              <span className="text-muted-foreground font-normal">
                • Updated {formatRankedDate(job.lastRankedAt)}
              </span>
            )}
          </div>
        );
      default:
        return (
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500/70" />
            <span>Ranked</span>
            {job.lastRankedAt && (
              <span className="font-normal">
                • Updated {formatRankedDate(job.lastRankedAt)}
              </span>
            )}
          </div>
        );
    }
  };

  return (
    <div className={cn(
      "bg-card border rounded-xl p-4 hover:shadow-card-hover hover:border-primary/40 transition-all duration-200 group flex flex-col justify-between gap-3",
      isActive ? "border-border shadow-2xs" : "border-border/60 opacity-90 bg-muted/20"
    )}>
      {/* 1. Top Header Row: Role Title, Status, Badges & Candidates CTA */}
      <div className="flex items-start justify-between gap-4 flex-wrap sm:flex-nowrap">
        {/* Left: Role Title & Status Pills */}
        <div className="min-w-0 space-y-2">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h3 
              onClick={onSelect}
              className="text-lg font-bold text-foreground hover:text-primary transition-colors cursor-pointer tracking-tight"
            >
              {job.title}
            </h3>

            {/* Interactive Status Pill */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleStatus();
              }}
              className={cn(
                "px-2.5 py-0.5 text-xs font-medium rounded-full border transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs group/status",
                isActive 
                  ? "bg-emerald-50 text-emerald-700 border-emerald-300 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800 hover:border-rose-300 hover:bg-rose-50/60" 
                  : "bg-muted text-muted-foreground border-border hover:border-emerald-400 hover:bg-emerald-50/70 hover:text-emerald-700 dark:hover:bg-emerald-950/40 dark:hover:text-emerald-300"
              )}
              title={isActive ? "Job is Active. Click to set Inactive." : (isExpired ? "Job is Expired. Click to extend by 30 days and activate." : "Job is Inactive. Click to make Active.")}
            >
              <span className={cn("w-2 h-2 rounded-full", isActive ? "bg-emerald-500 animate-pulse-soft" : isExpired ? "bg-rose-500" : "bg-muted-foreground/50")} />
              <span>{isActive ? "Active" : isExpired ? "Expired • Click to Extend" : "Inactive • Click to Activate"}</span>
            </button>

            {job.hireSortEnabled && <AIBadge size="sm" />}

            {/* Interactive Publish Status Pill (Published vs Unpublished) */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onTogglePublish();
              }}
              className={cn(
                "px-2.5 py-0.5 text-xs font-medium rounded-full border transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs",
                job.isPublic
                  ? "bg-muted/60 text-muted-foreground border-border/80 hover:bg-muted hover:text-foreground"
                  : "bg-amber-50 text-amber-700 border-amber-300 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800 hover:border-amber-400 hover:bg-amber-100/70"
              )}
              title={job.isPublic ? "Job is published on Careers Portal. Click to set Unpublished (Internal Only)." : "Job is Unpublished (Internal Only). Click to publish to Careers Portal."}
            >
              {job.isPublic ? (
                <>
                  <Globe className="w-3 h-3 text-muted-foreground shrink-0" />
                  <span>Public Careers</span>
                </>
              ) : (
                <>
                  <EyeOff className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>Unpublished</span>
                </>
              )}
            </button>

            {job.salary && (
              <span className="text-xs font-medium text-muted-foreground px-2 py-0.5 bg-muted/60 rounded border border-border/40">
                {job.salary}
              </span>
            )}
          </div>
        </div>

        {/* Right: Candidate Count & Primary Action CTA */}
        <div className="flex items-center gap-2 shrink-0">
          <div 
            onClick={onSelect}
            className="flex items-center gap-1.5 px-2.5 py-1 bg-muted/50 hover:bg-muted border border-border/70 rounded-md cursor-pointer transition-colors"
            title="Total applied candidates"
          >
            <Users className="w-3.5 h-3.5 text-primary" />
            <span className="text-sm font-bold text-foreground">{job.candidateCount}</span>
            <span className="text-[11px] text-muted-foreground">candidates</span>
          </div>

          <Button 
            onClick={onSelect}
            size="sm"
            className="h-7 px-2.5 text-xs gap-1 font-medium shadow-2xs cursor-pointer"
          >
            <span>View Candidates</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </Button>
        </div>
      </div>

      {/* 2. Middle Row: Clean Job Metadata Strip */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5 font-medium text-foreground/80">
          <Briefcase className="w-3.5 h-3.5 text-muted-foreground" />
          {job.department}
        </span>
        <span className="text-border/80">•</span>
        <span className="flex items-center gap-1.5">
          <MapPin className="w-3.5 h-3.5 text-muted-foreground" />
          {job.location}
        </span>
        <span className="text-border/80">•</span>
        <span className="flex items-center gap-1.5 capitalize whitespace-nowrap shrink-0">
          <Clock className="w-3.5 h-3.5 text-muted-foreground" />
          {job.type ? job.type.replace('-', ' ') : 'Full-Time'}
        </span>
        {job.experienceLevel && (
          <>
            <span className="text-border/80">•</span>
            <span className="flex items-center gap-1.5 whitespace-nowrap font-medium text-muted-foreground">
              <GraduationCap className="w-3.5 h-3.5 text-muted-foreground" />
              {job.experienceLevel}
            </span>
          </>
        )}
        <span className="text-border/80">•</span>
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          <Calendar className="w-3.5 h-3.5 text-muted-foreground" />
          Posted {job.postedDate}
        </span>
        <span className="text-border/80">•</span>
        <span 
          className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-muted/60 text-muted-foreground border border-border/70 font-medium"
          title={`Job Owner / Creator: ${job.creatorName || job.creatorEmail || 'Admin'}`}
        >
          <UserCheck className="w-3 h-3 text-muted-foreground" />
          <span>Created by <strong className="font-semibold text-foreground">{job.creatorName || job.creatorEmail || 'Admin'}</strong></span>
        </span>
        {job.expiresAt && (
          <>
            <span className="text-border/80">•</span>
            <span className={cn(
              "flex items-center gap-1.5 font-medium",
              isExpired ? "text-rose-600 dark:text-rose-400 font-semibold" : "text-muted-foreground"
            )}>
              <Clock className="w-3.5 h-3.5" />
              {isExpired ? `Expired on ${new Date(job.expiresAt).toLocaleDateString()}` : `Expires ${new Date(job.expiresAt).toLocaleDateString()}`}
            </span>
          </>
        )}
      </div>

      {/* 3. Footer Bar: AI Status & Utility Actions */}
      <div className="border-t border-border/60 pt-2.5 flex items-center justify-between flex-wrap gap-2">
        {/* Left: AI Status & View JD */}
        <div className="flex items-center gap-2">
          {getAIStatusDisplay()}
          <span className="text-border/80">•</span>
          <Button 
            variant="ghost"
            size="sm"
            onClick={(e) => {
              e.stopPropagation();
              onViewJD();
            }}
            className="h-6 text-[11px] text-muted-foreground hover:text-foreground hover:bg-muted gap-1 px-1.5 cursor-pointer font-normal"
          >
            <FileText className="w-3 h-3 text-muted-foreground" />
            <span>View JD</span>
          </Button>
        </div>

        {/* Right: Secondary Actions */}
        <div className="flex items-center gap-1">
          {!isActive && (
            <Button 
              size="sm"
              onClick={(e) => {
                e.stopPropagation();
                onToggleStatus();
              }}
              className="h-6 text-[11px] bg-emerald-600 hover:bg-emerald-700 text-white gap-1 px-2.5 font-medium shadow-2xs cursor-pointer mr-0.5"
              title={isExpired ? "Extend expiry by 30 days and reactivate role" : "Activate role and allow candidate applications"}
            >
              <Check className="w-3 h-3" />
              <span>{isExpired ? "Extend & Reactivate" : "Make Active"}</span>
            </Button>
          )}

          <Button 
            variant="ghost" 
            size="sm"
            onClick={(e) => {
              e.stopPropagation();
              onEdit();
            }}
            className="h-6 text-[11px] text-muted-foreground hover:text-foreground hover:bg-muted gap-1 px-2 cursor-pointer font-normal"
            title="Edit Job Details, Owner & Screening Questions"
          >
            <Pencil className="w-3 h-3 text-muted-foreground" />
            <span>Edit</span>
          </Button>

          <Button 
            variant="ghost" 
            size="sm"
            onClick={(e) => {
              e.stopPropagation();
              onEmbed();
            }}
            className="h-6 text-[11px] text-muted-foreground hover:text-foreground hover:bg-muted gap-1 px-2 cursor-pointer font-normal"
            title="Embed widget or share public link"
          >
            <Code2 className="w-3 h-3 text-muted-foreground" />
            <span>Embed & Share</span>
          </Button>

          <Button 
            variant="outline" 
            size="sm"
            className="h-6 text-[11px] border-border/80 text-muted-foreground hover:text-foreground hover:bg-muted gap-1 px-2 font-normal shadow-2xs cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              onEnableHireSort();
            }}
            title="Re-run AI candidate screening"
          >
            <Sparkles className="w-3 h-3 text-muted-foreground" />
            <span>{job.hireSortEnabled ? "Re-enable HireSortAi by Zool AI" : "Enable HireSortAi by Zool AI"}</span>
          </Button>

          <Button 
            variant="ghost" 
            size="sm"
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
            className="h-6 text-[11px] text-muted-foreground hover:text-destructive hover:bg-destructive/10 gap-1 px-1.5 cursor-pointer font-normal"
            title="Delete Job"
          >
            <Trash2 className="w-3 h-3 text-muted-foreground hover:text-destructive" />
            <span>Delete</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
