import { useState, useMemo, useEffect } from 'react';
import { mockCandidates, mockJobs } from '@/data/mockData';
import { Candidate, Job } from '@/types/hiresort';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { 
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { RelevanceLabel, AIBadge, RankBadge } from '@/components/ui/ai-badges';
import { CandidateDetail } from '@/components/flows/CandidateDetail';
import { TablePagination } from '@/components/ui/table-pagination';
import { usePagination } from '@/hooks/usePagination';
import { 
  Search, 
  Download,
  Mail,
  MapPin,
  Briefcase,
  Calendar,
  Eye,
  Star,
  Sparkles,
  Send,
  Filter,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { supabase } from '@/integrations/supabase/client';
import { useAuth, DEFAULT_ZOOL_CLIENT } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import { getInitials } from '@/lib/utils';
import { getAppBaseUrl } from '@/lib/app-url';
import { ScheduleInterviewModal } from '@/components/interviews/ScheduleInterviewModal';

const jobUuidMap: Record<string, string> = {
  'job-1': '11111111-1111-1111-1111-111111111111',
  'job-2': '22222222-2222-2222-2222-222222222222',
  'job-3': '33333333-3333-3333-3333-333333333333',
  'job-4': '44444444-4444-4444-4444-444444444444',
  'job-5': '55555555-5555-5555-5555-555555555555',
};

const candidateUuidMap: Record<string, string> = {
  'cand-1': 'a1111111-1111-1111-1111-111111111111',
  'cand-2': 'a2222222-2222-2222-2222-222222222222',
  'cand-3': 'a3333333-3333-3333-3333-333333333333',
  'cand-4': 'a4444444-4444-4444-4444-444444444444',
  'cand-5': 'a5555555-5555-5555-5555-555555555555',
  'cand-6': 'a6666666-6666-6666-6666-666666666666',
  'cand-7': 'a7777777-7777-7777-7777-777777777777',
  'cand-8': 'a8888888-8888-8888-8888-888888888888',
  'cand-9': 'a9999999-9999-9999-9999-999999999999',
  'cand-10': 'b1111111-1111-1111-1111-111111111111',
  'cand-11': 'b2222222-2222-2222-2222-222222222222',
  'cand-12': 'b3333333-3333-3333-3333-333333333333',
  'cand-13': 'b4444444-4444-4444-4444-444444444444',
  'cand-14': 'b5555555-5555-5555-5555-555555555555',
  'cand-15': 'b6666666-6666-6666-6666-666666666666',
  'cand-16': 'b7777777-7777-7777-7777-777777777777',
};

export default function Shortlisted() {
  const { client, clientId } = useAuth();
  const { toast } = useToast();
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loadingData, setLoadingData] = useState(true);

  useEffect(() => {
    async function loadData() {
      try {
        setLoadingData(true);
        let jobQuery = supabase.from('jobs').select('*');
        if (clientId && clientId !== 'hiresort-platform-hq') {
          jobQuery = jobQuery.eq('client_id', clientId);
        }
        const { data: dbJobs } = await jobQuery;
        const tenantJobIds = (dbJobs || []).map((j: any) => j.id);

        let candQuery = supabase.from('candidates').select('*');
        if (clientId && clientId !== 'hiresort-platform-hq') {
          candQuery = candQuery.eq('client_id', clientId);
        }
        const { data: rawCandidates } = await candQuery;

        // Ensure we show candidates belonging to this tenant (or all if in Platform HQ)
        const dbCandidates = (rawCandidates || []).filter((c: any) => {
          if (!clientId || clientId === 'hiresort-platform-hq') return true;
          if (c.client_id) return c.client_id === clientId;
          if (c.job_id && tenantJobIds.length > 0) return tenantJobIds.includes(c.job_id);
          return false;
        });

        let mappedJobs: Job[] = [];
        if (dbJobs && dbJobs.length > 0) {
          mappedJobs = dbJobs.map((j: any) => ({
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
            nice_to_have: j.nice_to_have || [],
            hireSortEnabled: j.hire_sort_enabled,
            aiProcessingStatus: j.ai_processing_status,
            lastRankedAt: j.last_ranked_at,
            candidateCount: j.candidate_count || 0
          }));
        }
        setJobs(mappedJobs);

        let mappedCandidates: Candidate[] = [];
        if (dbCandidates && dbCandidates.length > 0) {
          mappedCandidates = dbCandidates.map((c: any) => ({
            id: c.id,
            jobId: c.job_id,
            name: c.full_name,
            email: c.email,
            phone: c.phone || '',
            experience: c.experience,
            location: c.location || 'Remote',
            appliedDate: c.created_at ? new Date(c.created_at).toISOString().split('T')[0] : new Date().toISOString().split('T')[0],
            matchedSkills: (() => {
              const ms = c.matched_skills || c.matchedSkills || [];
              if (ms.length > 0) return ms;
              if (c.resume_text) {
                const match = c.resume_text.match(/Skills:\s*([^\n]+)/i);
                if (match) return match[1].split(',').map((s: string) => s.trim().replace(/\.$/, ''));
              }
              return [];
            })(),
            missingSkills: (() => {
              const ms = c.missing_skills || c.missingSkills || [];
              if (ms.length > 0) return ms;
              return [];
            })(),
            aiScore: (c.cosine_similarity !== null && c.cosine_similarity !== undefined) 
              ? c.ai_score 
              : ((c.cosineSimilarity !== null && c.cosineSimilarity !== undefined) ? c.aiScore : 'pending'),
            cosineSimilarity: (c.cosine_similarity !== null && c.cosine_similarity !== undefined) 
              ? c.cosine_similarity 
              : ((c.cosineSimilarity !== null && c.cosineSimilarity !== undefined) ? c.cosineSimilarity : null),
            predictiveInsights: (() => {
              const pi = c.predictive_insights || c.predictiveInsights || {};
              const score = c.ai_score || c.aiScore || 'medium';
              return {
                interviewPassProb: pi.interviewPassProb ?? (score === 'high' ? 82 : score === 'medium' ? 65 : 45),
                offerAcceptanceProb: pi.offerAcceptanceProb ?? (score === 'high' ? 78 : score === 'medium' ? 60 : 40),
                onboardingSuccessProb: pi.onboardingSuccessProb ?? (score === 'high' ? 92 : score === 'medium' ? 78 : 55),
                retentionRisk: pi.retentionRisk ?? (score === 'high' ? 'low' : score === 'medium' ? 'medium' : 'high'),
                retentionRiskFactor: pi.retentionRiskFactor || (score === 'high' ? 'Strong role alignment' : 'Flight risk based on tenure history'),
                timeToJoinEstimate: pi.timeToJoinEstimate || (score === 'high' ? '15-30 Days' : '30-45 Days'),
                assessment: pi.assessment
              };
            })(),
            aiExplanation: (c.predictive_insights as any)?.assessment || c.aiExplanation || '',
            isPinned: c.is_pinned || c.ai_score === 'high' || c.aiScore === 'high' || false,
            status: c.status || (c.is_pinned || c.ai_score === 'high' ? 'shortlisted' : 'applied'),
            pipelineStage: c.pipeline_stage || (c.status === 'interviewing' ? 'interviewing' : (c.is_pinned || c.ai_score === 'high' ? 'shortlisted' : 'applied')),
            company: c.company || (c.predictive_insights as any)?.company || 'Independent',
            currentRole: c.role_title || (c.predictive_insights as any)?.currentRole || c.current_role || c.currentRole || 'Software Engineer',
            resumeText: c.resume_text || c.resumeText || '',
            resumeUrl: c.resume_url || c.resumeUrl || '',
            customAnswers: c.custom_answers || c.customAnswers || {}
          }));
        }
        const filteredShortlisted = mappedCandidates.filter(c => 
          c.aiScore === 'high' || 
          c.isPinned || 
          c.status === 'shortlisted' || 
          c.pipelineStage === 'shortlisted' ||
          c.status === 'interviewing' ||
          c.pipelineStage === 'interviewing'
        );
        setCandidates(filteredShortlisted);
      } catch (err) {
        console.error('Error loading shortlisted candidates:', err);
        setJobs([]);
        setCandidates([]);
      } finally {
        setLoadingData(false);
      }
    }
    loadData();
  }, [clientId]);
  
  const [searchQuery, setSearchQuery] = useState('');
  const [filterJob, setFilterJob] = useState<string>('all');
  const [selectedCandidate, setSelectedCandidate] = useState<Candidate | null>(null);
  const [interviewCandidate, setInterviewCandidate] = useState<Candidate | null>(null);

  // Create a job lookup map for efficient access
  const jobMap = useMemo(() => {
    const map: Record<string, Job> = {};
    jobs.forEach(job => { map[job.id] = job; });
    return map;
  }, [jobs]);

  const filteredCandidates = useMemo(() => {
    const filtered = candidates.filter((candidate) => {
      const matchesSearch = 
        (candidate.name || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
        (candidate.email || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
        (candidate.company || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
        (candidate.currentRole || '').toLowerCase().includes(searchQuery.toLowerCase());

      const matchesJob = filterJob === 'all' || candidate.jobId === filterJob;

      return matchesSearch && matchesJob;
    });
    return [...filtered].sort((a, b) => {
      const simA = a.cosineSimilarity || 0;
      const simB = b.cosineSimilarity || 0;
      return simB - simA;
    });
  }, [candidates, searchQuery, filterJob]);

  // Pagination
  const {
    currentPage,
    totalPages,
    paginatedData,
    goToPage,
    nextPage,
    prevPage,
    hasNextPage,
    hasPrevPage,
    startIndex,
    endIndex,
    totalItems,
  } = usePagination({ data: filteredCandidates, itemsPerPage: 10 });

  // Reset to page 1 when filters change
  useEffect(() => {
    goToPage(1);
  }, [searchQuery, filterJob]);

  const handleViewCandidate = (candidate: Candidate) => {
    setSelectedCandidate(candidate);
  };

  const handleCloseDetail = () => {
    setSelectedCandidate(null);
  };

  const handleToggleShortlist = (candidateId: string, isShortlisted: boolean) => {
    if (!isShortlisted) {
      setCandidates(prev => prev.filter(c => c.id !== candidateId));
      setSelectedCandidate(null);
    } else {
      setCandidates(prev => prev.map(c => c.id === candidateId ? { ...c, isPinned: true, status: 'shortlisted' } : c));
    }
  };

  const handleExportCSV = () => {
    if (filteredCandidates.length === 0) {
      toast({ title: 'No Data', description: 'No shortlisted candidates to export.' });
      return;
    }
    const headers = [
      'Rank', 'Name', 'Email', 'Phone', 'Applied Job', 'Current Role', 'Company', 'Experience (Yrs)', 'Match Score (%)', 'AI Rating', 'Status'
    ];
    const rows = filteredCandidates.map((c, idx) => [
      idx + 1,
      `"${(c.name || '').replace(/"/g, '""')}"`,
      `"${(c.email || '').replace(/"/g, '""')}"`,
      `"${(c.phone || '').replace(/"/g, '""')}"`,
      `"${(c.jobId ? jobMap[c.jobId]?.title || 'Unassigned' : 'Unassigned').replace(/"/g, '""')}"`,
      `"${(c.currentRole || '').replace(/"/g, '""')}"`,
      `"${(c.company || '').replace(/"/g, '""')}"`,
      c.experience || 0,
      c.cosineSimilarity !== null && c.cosineSimilarity !== undefined ? Math.round(c.cosineSimilarity * 100) : '--',
      c.aiScore || 'pending',
      c.status || 'shortlisted'
    ]);
    const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `shortlisted_candidates_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    toast({
      title: 'Export Complete ✨',
      description: `Exported ${filteredCandidates.length} shortlisted candidates to CSV.`
    });
  };

  const handleShareWithHiringManager = () => {
    const shareUrl = `${getAppBaseUrl()}/shortlisted?filterJob=${filterJob}`;
    if (navigator.clipboard) {
      navigator.clipboard.writeText(shareUrl).catch(() => {});
    }
    toast({
      title: 'Shortlist Link Copied 📋',
      description: `Shareable packet link for ${filteredCandidates.length} candidates copied to clipboard for your Hiring Manager.`
    });
  };

  const handleFeedback = async (type: 'good' | 'poor') => {
    if (!selectedCandidate) return;
    const candId = selectedCandidate.id;
    try {
      await supabase
        .from('candidates')
        .update({
          custom_answers: {
            ...((selectedCandidate as any).custom_answers || (selectedCandidate as any).customAnswers || {}),
            recruiter_feedback: type,
            feedback_at: new Date().toISOString()
          }
        })
        .eq('id', candId);
    } catch (e) {
      console.warn('Could not save feedback to DB:', e);
    }
    toast({
      title: type === 'good' ? 'Feedback Saved: Accurate Match 👍' : 'Feedback Saved: Poor Match 👎',
      description: 'Your rating helps calibrate the ATS scoring model.'
    });
  };

  return (
    <div className="p-4 sm:p-5 animate-fade-in">
      {/* Unified Toolbar: Search & Job Filter on Left, Count & Actions on Right */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 mb-4">
        <div className="flex items-center gap-2.5 flex-1 w-full sm:w-auto max-w-xl">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
            <Input
              placeholder="Search shortlisted candidates..."
              className="pl-9 h-8 text-xs"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          
          <Select value={filterJob} onValueChange={setFilterJob}>
            <SelectTrigger className="w-[180px] sm:w-[200px] h-8 text-xs">
              <Filter className="w-3.5 h-3.5 mr-1.5 text-muted-foreground" />
              <SelectValue placeholder="Filter by Job" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all" className="text-xs">All Jobs</SelectItem>
              {jobs.map(job => (
                <SelectItem key={job.id} value={job.id} className="text-xs">{job.title}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto justify-between sm:justify-end">
          <p className="text-xs text-muted-foreground hidden md:block mr-1">
            {filteredCandidates.length} {filteredCandidates.length === 1 ? 'candidate' : 'candidates'} ready
          </p>
          <Button 
            variant="outline" 
            size="sm" 
            className="h-8 text-xs gap-1.5"
            onClick={handleExportCSV}
          >
            <Download className="w-3.5 h-3.5" />
            Export
          </Button>
          <Button 
            size="sm" 
            className="h-8 text-xs gap-1.5 shadow-sm"
            onClick={handleShareWithHiringManager}
          >
            <Send className="w-3.5 h-3.5" />
            Share with Hiring Manager
          </Button>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-3 gap-3 mb-4">
        <Card className="p-3">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-ai-surface flex items-center justify-center shrink-0">
              <AIBadge size="sm" />
            </div>
            <div>
              <p className="text-xl font-bold text-foreground">
                {candidates.filter(c => c.aiScore === 'high').length}
              </p>
              <p className="text-xs text-muted-foreground">AI Suggested</p>
            </div>
          </div>
        </Card>
        <Card className="p-3">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
              <Star className="w-4 h-4 text-primary" />
            </div>
            <div>
              <p className="text-xl font-bold text-foreground">
                {candidates.filter(c => c.isPinned).length}
              </p>
              <p className="text-xs text-muted-foreground">Recruiter Picks</p>
            </div>
          </div>
        </Card>
        <Card className="p-3">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-success/10 flex items-center justify-center shrink-0">
              <Briefcase className="w-4 h-4 text-success" />
            </div>
            <div>
              <p className="text-xl font-bold text-foreground">
                {jobs.filter(j => j.hireSortEnabled).length}
              </p>
              <p className="text-xs text-muted-foreground">Active Jobs</p>
            </div>
          </div>
        </Card>
      </div>

      {/* Candidates Table */}
      <div className="bg-card border border-border rounded-xl overflow-hidden shadow-2xs">
        <table className="w-full">
          <thead className="bg-muted/50 border-b border-border">
             <tr>
              <th className="text-left px-3.5 py-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground w-14">Rank</th>
              <th className="text-left px-3.5 py-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Candidate</th>
              <th className="text-left px-3.5 py-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Applied For</th>
              <th className="text-left px-3.5 py-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Current Role</th>
              <th className="text-left px-3.5 py-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Match</th>
              <th className="text-left px-3.5 py-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Source</th>
              <th className="text-left px-3.5 py-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Added</th>
              <th className="text-left px-3.5 py-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {paginatedData.map((candidate, index) => (
              <tr 
                key={candidate.id}
                className={cn(
                  "hover:bg-muted/30 transition-colors cursor-pointer",
                  selectedCandidate?.id === candidate.id && "bg-muted/50"
                )}
                onClick={() => handleViewCandidate(candidate)}
              >
                <td className="px-3.5 py-2.5">
                  <RankBadge rank={startIndex + index + 1} score={candidate.aiScore || 'low'} />
                </td>
                <td className="px-3.5 py-2.5">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-full bg-primary/10 border border-primary/20 flex items-center justify-center shrink-0">
                      <span className="text-xs font-bold text-primary">
                        {getInitials(candidate.name)}
                      </span>
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <p className="font-medium text-xs text-foreground">{candidate.name}</p>
                        {candidate.status === 'interviewing' || candidate.pipelineStage === 'interviewing' ? (
                          <Badge variant="outline" className="bg-purple-500/10 text-purple-700 border-purple-200 text-[10px] py-0 px-1.5 font-medium flex items-center gap-1">
                            <Calendar className="w-2.5 h-2.5" />
                            Interviewing
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="bg-amber-500/10 text-amber-700 border-amber-200 text-[10px] py-0 px-1.5 font-medium flex items-center gap-1">
                            <Star className="w-2.5 h-2.5 fill-amber-500 text-amber-500" />
                            Shortlisted
                          </Badge>
                        )}
                      </div>
                      <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                        <Mail className="w-3 h-3" />
                        {candidate.email}
                      </p>
                    </div>
                  </div>
                </td>
                <td className="px-3.5 py-2.5">
                  <p className="text-xs font-medium text-foreground">
                    {candidate.jobId ? jobMap[candidate.jobId]?.title || 'Unknown Job' : 'Not specified'}
                  </p>
                  {candidate.jobId && jobMap[candidate.jobId] && (
                    <p className="text-[11px] text-muted-foreground">{jobMap[candidate.jobId].department}</p>
                  )}
                </td>
                <td className="px-3.5 py-2.5">
                  <div>
                    <p className="text-xs text-foreground">{candidate.currentRole}</p>
                    <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                      <Briefcase className="w-3 h-3" />
                      {candidate.company}
                    </p>
                  </div>
                </td>
                <td className="px-3.5 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className={cn(
                      "text-xs font-bold tabular-nums",
                      candidate.cosineSimilarity !== null && candidate.cosineSimilarity !== undefined && candidate.cosineSimilarity >= 0.8 && "text-success",
                      candidate.cosineSimilarity !== null && candidate.cosineSimilarity !== undefined && candidate.cosineSimilarity >= 0.5 && candidate.cosineSimilarity < 0.8 && "text-warning",
                      (candidate.cosineSimilarity === null || candidate.cosineSimilarity === undefined || candidate.cosineSimilarity < 0.5) && "text-muted-foreground"
                    )}>
                      {candidate.cosineSimilarity !== null && candidate.cosineSimilarity !== undefined 
                        ? `${(candidate.cosineSimilarity * 100).toFixed(0)}%` 
                        : "--%"}
                    </span>
                    <RelevanceLabel score={candidate.aiScore || 'low'} />
                  </div>
                </td>
                <td className="px-3.5 py-2.5">
                  {candidate.aiScore === 'high' ? (
                    <Badge 
                      variant="secondary"
                      className="bg-primary/10 text-primary border-0 gap-1 text-[11px] py-0 px-1.5"
                    >
                      <Sparkles className="w-3 h-3" />
                      AI
                    </Badge>
                  ) : (
                    <Badge variant="secondary" className="text-[11px] py-0 px-1.5">
                      Recruiter Pick
                    </Badge>
                  )}
                </td>
                <td className="px-3.5 py-2.5">
                  <p className="text-xs text-muted-foreground flex items-center gap-1">
                    <Calendar className="w-3 h-3" />
                    {candidate.appliedDate}
                  </p>
                </td>
                <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                  <div className="flex items-center justify-end gap-1.5">
                    <Button 
                      variant="outline" 
                      size="sm"
                      className="h-7 px-2.5 text-xs text-purple-700 hover:text-purple-800 hover:bg-purple-50 border-purple-200 gap-1 font-medium shadow-2xs"
                      onClick={(e) => {
                        e.stopPropagation();
                        setInterviewCandidate(candidate);
                      }}
                      title="Schedule Interview Round"
                    >
                      <Calendar className="w-3.5 h-3.5 text-purple-600" />
                      Schedule
                    </Button>
                    <Button 
                      variant="ghost" 
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleViewCandidate(candidate);
                      }}
                    >
                      <Eye className="w-3.5 h-3.5 mr-1" />
                      View
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {filteredCandidates.length === 0 && (
          <div className="p-12 text-center">
            <Star className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" />
            <p className="text-foreground font-medium mb-1">No shortlisted candidates yet</p>
            <p className="text-sm text-muted-foreground">
              Enable HireSortAi by Zool AI on your jobs to get candidate recommendations
            </p>
          </div>
        )}
      </div>

      {/* Pagination */}
      <TablePagination
        currentPage={currentPage}
        totalPages={totalPages}
        startIndex={startIndex}
        endIndex={endIndex}
        totalItems={totalItems}
        hasNextPage={hasNextPage}
        hasPrevPage={hasPrevPage}
        onNextPage={nextPage}
        onPrevPage={prevPage}
        onGoToPage={goToPage}
      />

      {/* Candidate Detail Slide-over */}
      {selectedCandidate && (
        <CandidateDetail 
          candidate={selectedCandidate}
          job={jobs.find(j => j.id === selectedCandidate.jobId)}
          onClose={handleCloseDetail}
          onFeedback={handleFeedback}
          onToggleShortlist={handleToggleShortlist}
          onCandidateUpdate={(updated) => {
            setSelectedCandidate(updated);
            setCandidates(prev => prev.map(c => c.id === updated.id ? { ...c, ...updated } : c));
          }}
        />
      )}

      {/* Direct Schedule Interview Modal */}
      {interviewCandidate && (
        <ScheduleInterviewModal
          isOpen={Boolean(interviewCandidate)}
          onClose={() => setInterviewCandidate(null)}
          candidate={interviewCandidate}
          job={interviewCandidate.jobId ? jobMap[interviewCandidate.jobId] : undefined}
          onScheduled={(newInt) => {
            setCandidates(prev => prev.map(c => 
              c.id === newInt.candidateId 
                ? { ...c, status: 'interviewing', pipelineStage: 'interviewing' } 
                : c
            ));
          }}
        />
      )}
    </div>
  );
}
