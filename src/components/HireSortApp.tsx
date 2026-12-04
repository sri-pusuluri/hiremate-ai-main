import { useState, useEffect } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { JobDashboard } from '@/components/flows/JobDashboard';
import { OnboardingModal } from '@/components/flows/OnboardingModal';
import { analyzeCandidateWithAI } from '@/lib/ai-screening';
import { ProcessingState } from '@/components/flows/ProcessingState';
import { RankedCandidatesList } from '@/components/flows/RankedCandidatesList';
import { CandidateDetail } from '@/components/flows/CandidateDetail';
import { ShortlistReview } from '@/components/flows/ShortlistReview';
import { FeedbackModal } from '@/components/flows/FeedbackModal';
import { EdgeStatesPreview } from '@/components/flows/EdgeStates';
import { FlowScreen, Job, Candidate } from '@/types/hiresort';
import { mockJobs, mockCandidates } from '@/data/mockData';
import { Button } from '@/components/ui/button';
import { ChevronRight, Eye } from 'lucide-react';
import { cn } from '@/lib/utils';



const logAICosting = async (
  jobId: string,
  candidateName: string,
  provider: string,
  modelName: string,
  prompt: string,
  outputJson: any
) => {
  const inputTokens = Math.round(prompt.length / 4);
  const outputTokens = Math.round(JSON.stringify(outputJson || {}).length / 4);
  
  let inputCostPerMillion = 1.0;
  let outputCostPerMillion = 3.0;

  if (provider === 'openai') {
    if (modelName === 'gpt-5.6-luna') {
      inputCostPerMillion = 0.15;
      outputCostPerMillion = 0.60;
    } else if (modelName === 'gpt-5.6-terra') {
      inputCostPerMillion = 1.0;
      outputCostPerMillion = 3.0;
    } else if (modelName === 'gpt-5.6-sol') {
      inputCostPerMillion = 3.0;
      outputCostPerMillion = 12.0;
    } else {
      inputCostPerMillion = 2.50;
      outputCostPerMillion = 10.00;
    }
  } else if (provider === 'claude') {
    inputCostPerMillion = 3.00;
    outputCostPerMillion = 15.00;
  } else if (provider === 'gemini') {
    if (modelName.includes('flash')) {
      inputCostPerMillion = 0.075;
      outputCostPerMillion = 0.30;
    } else {
      inputCostPerMillion = 1.25;
      outputCostPerMillion = 5.00;
    }
  }

  const inputCostUsd = (inputTokens / 1_000_000) * inputCostPerMillion;
  const outputCostUsd = (outputTokens / 1_000_000) * outputCostPerMillion;

  const logData = {
    job_id: jobId,
    candidate_name: candidateName,
    model_name: modelName,
    provider: provider,
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    input_cost_usd: parseFloat(inputCostUsd.toFixed(6)),
    output_cost_usd: parseFloat(outputCostUsd.toFixed(6)),
    analyzed_prompt: prompt,
    output_received: outputJson || {},
    created_at: new Date().toISOString()
  };

  const useMock = localStorage.getItem('use_mock_supabase') === 'true';
  if (useMock) {
    const existingLogsStr = localStorage.getItem('hiremate_ai_analysis_logs') || '[]';
    const logs = JSON.parse(existingLogsStr);
    logs.push({ ...logData, id: Math.random().toString(36).substring(7) });
    localStorage.setItem('hiremate_ai_analysis_logs', JSON.stringify(logs));
    console.log("[Client AI Log] Saved mock costing log:", logData);
  } else {
    try {
      const { error } = await supabase
        .from('ai_analysis_logs')
        .insert(logData);
      if (error) {
        console.error("[Client AI Log] Failed to save DB log:", error);
      } else {
        console.log("[Client AI Log] Saved DB costing log successfully!");
      }
    } catch (err) {
      console.error("[Client AI Log] DB log insert error:", err);
    }
  }
};

// --- SEMANTIC VECTOR MATH ---
function computeCosineSimilarity(vecA: number[], vecB: number[]): number {
  if (vecA.length !== vecB.length) return 0;
  let dotProduct = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    dotProduct += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}

async function getEmbeddings(text: string, provider: string, key: string): Promise<number[] | null> {
  try {
    if (provider === 'openai' && key) {
      const res = await fetch("https://api.openai.com/v1/embeddings", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${key}` },
        body: JSON.stringify({ model: "text-embedding-3-small", input: text })
      });
      if (res.ok) {
        const data = await res.json();
        return data.data?.[0]?.embedding || null;
      }
    } else if (provider === 'gemini' && key) {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/text-embedding-004:embedContent?key=${key}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "models/text-embedding-004", content: { parts: [{ text: text }] } })
      });
      if (res.ok) {
        const data = await res.json();
        return data.embedding?.values || null;
      }
    }
  } catch (err) {
    console.error("Failed to generate embedding:", err);
  }
  return null;
}
// ----------------------------

export function HireSortApp() {
  const navigate = useNavigate();
  const params = useParams<{ jobId?: string }>();
  const [searchParams] = useSearchParams();

  const targetJobId = params.jobId || searchParams.get('jobId');

  const [currentView, setCurrentView] = useState('jobs');
  const [currentScreen, setCurrentScreen] = useState<FlowScreen>(targetJobId ? 'ranked-list' : 'job-dashboard');
  const [selectedJob, setSelectedJob] = useState<Job | null>(null);
  const [loadingJob, setLoadingJob] = useState<boolean>(Boolean(targetJobId));
  const [selectedCandidate, setSelectedCandidate] = useState<Candidate | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [showShortlist, setShowShortlist] = useState(false);
  const [showFeedback, setShowFeedback] = useState(false);
  const [shortlistCandidates, setShortlistCandidates] = useState<Candidate[]>([]);
  const [isActualProcessingComplete, setIsActualProcessingComplete] = useState(false);

  // Sync state with URL parameter /jobs/:jobId or ?jobId=...
  useEffect(() => {
    if (!targetJobId) {
      if (currentScreen !== 'job-dashboard') {
        setCurrentScreen('job-dashboard');
        setSelectedJob(null);
      }
      setLoadingJob(false);
      return;
    }

    if (selectedJob && selectedJob.id === targetJobId) {
      if (currentScreen !== 'ranked-list') {
        setCurrentScreen('ranked-list');
      }
      setLoadingJob(false);
      return;
    }

    let isMounted = true;
    setLoadingJob(true);

    async function loadTargetJob() {
      // 1. Check in-memory mockJobs first
      const foundInMock = mockJobs.find((j) => j.id === targetJobId);
      if (foundInMock) {
        if (isMounted) {
          setSelectedJob(foundInMock);
          setCurrentScreen('ranked-list');
          setLoadingJob(false);
        }
        return;
      }

      // 1b. Check localStorage mock jobs cache
      try {
        const rawMock = localStorage.getItem('hiremate_mock_jobs');
        if (rawMock) {
          const parsed = JSON.parse(rawMock);
          const foundStored = parsed.find((j: any) => j.id === targetJobId);
          if (foundStored) {
            if (isMounted) {
              setSelectedJob(foundStored);
              setCurrentScreen('ranked-list');
              setLoadingJob(false);
            }
            return;
          }
        }
      } catch (e) {}

      // 2. Fetch from Supabase
      try {
        const { data: j, error } = await supabase
          .from('jobs')
          .select('*')
          .eq('id', targetJobId)
          .maybeSingle();

        if (error || !j) {
          console.warn('Job not found in Supabase for ID:', targetJobId);
          if (isMounted) {
            setLoadingJob(false);
          }
          return;
        }

        const { count } = await supabase
          .from('candidates')
          .select('id', { count: 'exact', head: true })
          .eq('job_id', targetJobId);

        if (!isMounted) return;

        const isExpired = j.expires_at ? new Date(j.expires_at) < new Date() : false;
        const resolvedStatus = isExpired ? 'inactive' : (j.status || 'active');

        const mappedJob: Job = {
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
          hireSortEnabled: j.hire_sort_enabled ?? j.hireSortEnabled ?? true,
          aiProcessingStatus: j.ai_processing_status || j.aiProcessingStatus || 'complete',
          lastRankedAt: j.last_ranked_at || j.lastRankedAt,
          candidateCount: count || 0,
          isPublic: j.is_public !== undefined && j.is_public !== null ? Boolean(j.is_public) : true,
          slug: j.slug,
          status: resolvedStatus,
          expiresAt: j.expires_at || undefined,
          customQuestions: j.custom_questions || [],
          postedDate: j.created_at ? new Date(j.created_at).toISOString().split('T')[0] : new Date().toISOString().split('T')[0],
          createdBy: j.created_by || null,
        };

        setSelectedJob(mappedJob);
        setCurrentScreen('ranked-list');
      } catch (err) {
        console.error('Failed to load target job:', err);
        if (isMounted) {
          navigate('/jobs', { replace: true });
        }
      } finally {
        if (isMounted) {
          setLoadingJob(false);
        }
      }
    }

    loadTargetJob();

    return () => {
      isMounted = false;
    };
  }, [targetJobId]);

  const handleSelectJob = (job: Job) => {
    setSelectedJob(job);
    navigate(`/jobs/${job.id}`);
    if (job.hireSortEnabled && job.aiProcessingStatus === 'complete') {
      setCurrentScreen('ranked-list');
    } else if (job.hireSortEnabled && job.aiProcessingStatus === 'processing') {
      setCurrentScreen('ranked-list');
    } else {
      setCurrentScreen('ranked-list');
    }
  };

  const handleEnableHireSort = (job: Job) => {
    setSelectedJob(job);
    setShowOnboarding(true);
  };

  const handleConfirmOnboarding = async () => {
    setShowOnboarding(false);
    setIsActualProcessingComplete(false);
    // Show the processing screen before transitioning to ranked list
    setCurrentScreen('processing');

    if (selectedJob) {
      try {
        await supabase
          .from('jobs')
          .update({
            hire_sort_enabled: true,
            ai_processing_status: 'processing'
          })
          .eq('id', selectedJob.id);
          
        setSelectedJob(prev => prev ? {
          ...prev,
          hireSortEnabled: true,
          aiProcessingStatus: 'processing'
        } : null);

        // Kick off background processing and signal completion when done
        processCandidatesInBg(selectedJob).then(() => {
          setIsActualProcessingComplete(true);
        });
      } catch (err) {
        console.error("Failed to enable HireSort in database:", err);
        // If DB update fails, still show processing screen gracefully
        setIsActualProcessingComplete(true);
      }
    }
  };

  const analyzeCandidateWithLLM = async (candidateName: string, resumeText: string, jobTitle: string, jobDesc: string) => {
    const provider = localStorage.getItem('ai_provider') || 'openai';
    const geminiKey = localStorage.getItem('gemini_api_key');
    const openaiKey = localStorage.getItem('openai_api_key');
    const claudeKey = localStorage.getItem('claude_api_key');
    const geminiModel = localStorage.getItem('gemini_model') || 'gemini-1.5-pro';
    const openaiModel = localStorage.getItem('openai_model') || 'gpt-5.6-luna';
    const claudeModel = localStorage.getItem('claude_model') || 'claude-3-5-sonnet-latest';

    const prompt = `You are an AI recruitment system. Analyze this candidate's resume against the Job Description.
    
    Job Title: ${jobTitle}
    Job Description: ${jobDesc}
    
    Candidate Name: ${candidateName}
    Candidate Resume: ${resumeText || 'No resume text provided.'}
    
    Return a structured JSON object matching this schema:
    {
      "score": "high" | "medium" | "low",
      "similarity": number (between 0.0 and 1.0 representing overall match percentage),
      "interviewPassProb": number (0 to 100),
      "offerAcceptanceProb": number (0 to 100),
      "onboardingSuccessProb": number (0 to 100),
      "retentionRisk": "low" | "medium" | "high",
      "retentionRiskFactor": "short reason why retention is low/medium/high, e.g. Stable tenure",
      "timeToJoinEstimate": "estimated time to join, e.g. 15 days, 30 days, Immediate",
      "assessment": "detailed recruiter assessment of candidate fit",
      "matchedSkills": ["skill1", "skill2"],
      "missingSkills": ["skill1", "skill2"],
      "aiGeneratedProbability": number (0 to 100, probability that the resume was written by AI like ChatGPT),
      "aiGeneratedReasoning": "short reason why you think it is AI or human generated"
    }
    
    Return ONLY the raw JSON object. Do not include markdown blocks or wrappers.`;

    let result: any = null;
    try {
      if (provider === 'openai' && openaiKey) {
        console.log("[Client AI] Calling OpenAI GPT-4o API directly...");
        const res = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${openaiKey}`
          },
          body: JSON.stringify({
            model: openaiModel,
            messages: [{ role: "user", content: prompt }],
            response_format: { type: "json_object" }
          })
        });
        if (res.ok) {
          const data = await res.json();
          result = JSON.parse(data.choices?.[0]?.message?.content || "{}");
        }
      } else if (provider === 'claude' && claudeKey) {
        console.log("[Client AI] Calling Anthropic Claude Messages API directly...");
        const res = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": claudeKey,
            "anthropic-version": "2023-06-01",
            "dangerously-allow-browser": "true"
          },
          body: JSON.stringify({
            model: claudeModel,
            max_tokens: 1000,
            system: "You are a recruiter. Output ONLY a valid JSON object matching the requested schema. No markdown ticks or wrappers.",
            messages: [{ role: "user", content: prompt }]
          })
        });
        if (res.ok) {
          const data = await res.json();
          result = JSON.parse(data.content?.[0]?.text || "{}");
        }
      } else if (provider === 'gemini' && geminiKey) {
        console.log("[Client AI] Calling Google Gemini API directly...");
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent?key=${geminiKey}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: "application/json" }
          })
        });
        if (res.ok) {
          const data = await res.json();
          result = JSON.parse(data.candidates?.[0]?.content?.parts?.[0]?.text || "{}");
        }
      }

      if (result && selectedJob) {
        // --- TRUE SEMANTIC VECTOR MATH ---
        // If the provider is openai or gemini, get real vector embeddings for JD and Resume
        if (((provider === 'openai' && openaiKey) || (provider === 'gemini' && geminiKey)) && resumeText) {
          const activeKey = provider === 'openai' ? openaiKey : geminiKey;
          if (activeKey) {
            console.log(`[Client AI] Computing true semantic vectors using ${provider}...`);
            const [jdVector, resumeVector] = await Promise.all([
              getEmbeddings(jobDesc, provider, activeKey),
              getEmbeddings(resumeText, provider, activeKey)
            ]);

            if (jdVector && resumeVector) {
              const trueSimilarity = computeCosineSimilarity(jdVector, resumeVector);
              console.log(`[Client AI] True cosine similarity computed: ${trueSimilarity}`);
              
              // We'll append this to the result to override the LLM's guessed similarity
              result.trueCosineSimilarity = trueSimilarity;
              // We still keep result.similarity as the LLM's subjective score for comparison!
            }
          }
        }
        // ---------------------------------

        const activeModel = provider === 'openai' ? openaiModel : (provider === 'claude' ? claudeModel : geminiModel);
        await logAICosting(selectedJob.id, candidateName, provider, activeModel, prompt, result);
      }
    } catch (err) {
      console.error("[Client AI] API request failed:", err);
    }
    return result;
  };

  const processCandidatesInBg = async (jobToProcess: Job) => {
    if (jobToProcess) {
      try {
        const nowStr = new Date().toISOString();
        
        // 1. Update job status to complete
        await supabase
          .from('jobs')
          .update({
            hire_sort_enabled: true,
            ai_processing_status: 'complete',
            last_ranked_at: nowStr
          })
          .eq('id', jobToProcess.id);

        // 2. Perform live AI analysis on all candidates for this job
        const { data: jobCands } = await supabase
          .from('candidates')
          .select('id, full_name, resume_text, resume_url')
          .eq('job_id', jobToProcess.id);

        if (jobCands) {
          for (let i = 0; i < jobCands.length; i++) {
            const cand = jobCands[i];
            await analyzeCandidateWithAI(cand, jobToProcess);
          }
        }

        setSelectedJob(prev => prev ? {
          ...prev,
          hireSortEnabled: true,
          aiProcessingStatus: 'complete',
          lastRankedAt: nowStr.split('T')[0]
        } : null);
      } catch (err) {
        console.error("Failed to complete processing in database:", err);
      }
    }
  };

  const handleSelectCandidate = (candidate: Candidate) => {
    setSelectedCandidate(candidate);
  };

  const handleCreateShortlist = (candidates: Candidate[]) => {
    setShortlistCandidates(candidates);
    setShowShortlist(true);
  };

  const handleConfirmShortlist = () => {
    setShowShortlist(false);
    setShowFeedback(true);
  };

  const handleFeedbackComplete = () => {
    setShowFeedback(false);
    navigate('/jobs');
    setCurrentScreen('job-dashboard');
    setSelectedJob(null);
  };



  const getTopBarProps = () => {
    switch (currentScreen) {
      case 'job-dashboard':
        return { title: 'Jobs', subtitle: 'Manage your open positions' };
      case 'processing':
        return { title: selectedJob?.title || 'Processing', subtitle: 'AI ranking in progress' };
      case 'ranked-list':
        return { title: selectedJob?.title || 'Candidates', subtitle: `${selectedJob?.candidateCount || 0} candidates` };
      case 'edge-states':
        return { title: 'Edge States', subtitle: 'Handling exceptional scenarios' };
      default:
        return { title: 'HireSortAi by Zool', subtitle: '' };
    }
  };

  const renderMainContent = () => {
    switch (currentScreen) {
      case 'job-dashboard':
        return (
          <JobDashboard 
            onSelectJob={handleSelectJob}
            onEnableHireSort={handleEnableHireSort}
          />
        );
      case 'processing':
        return (
          <ProcessingState
            jobTitle={selectedJob?.title || 'Job'}
            totalCandidates={selectedJob?.candidateCount || 0}
            isActualProcessingComplete={isActualProcessingComplete}
            onComplete={() => {
              setCurrentScreen('ranked-list');
              setIsActualProcessingComplete(false);
            }}
          />
        );
      case 'ranked-list':
        if (loadingJob && !selectedJob) {
          return (
            <div className="p-12 flex items-center justify-center min-h-[400px]">
              <div className="text-center space-y-3">
                <div className="w-8 h-8 rounded-full border-2 border-primary border-t-transparent animate-spin mx-auto" />
                <p className="text-sm font-medium text-foreground">Loading job and candidates...</p>
                <p className="text-xs text-muted-foreground">Preparing candidate rankings and evaluations</p>
              </div>
            </div>
          );
        }
        if (!selectedJob) {
          return (
            <div className="p-12 text-center max-w-md mx-auto my-12 bg-card border border-border rounded-xl space-y-4">
              <h3 className="font-semibold text-lg text-foreground">Job Details Unavailable</h3>
              <p className="text-sm text-muted-foreground">
                Could not load the requested job. It may have been archived or removed.
              </p>
              <Button 
                onClick={() => { 
                  navigate('/jobs'); 
                  setCurrentScreen('job-dashboard'); 
                  setSelectedJob(null); 
                }}
              >
                Back to Jobs
              </Button>
            </div>
          );
        }
        return (
          <RankedCandidatesList
            onSelectCandidate={handleSelectCandidate}
            onCreateShortlist={handleCreateShortlist}
            selectedJob={selectedJob || undefined}
            onBack={() => {
              navigate('/jobs');
              setCurrentScreen('job-dashboard');
              setSelectedJob(null);
            }}
          />
        );
      case 'edge-states':
        return <EdgeStatesPreview />;
      default:
        return (
          <JobDashboard 
            onSelectJob={handleSelectJob}
            onEnableHireSort={handleEnableHireSort}
          />
        );
    }
  };

  return (
    <div className="flex h-full">
      {/* Main Content */}
      <div className="flex-1 overflow-y-auto relative">
        {renderMainContent()}
      </div>

      {/* Modals & Overlays */}
      {showOnboarding && selectedJob && (
        <OnboardingModal
          jobTitle={selectedJob.title}
          candidateCount={selectedJob.candidateCount}
          isReenabling={Boolean(selectedJob.hireSortEnabled)}
          onEnable={handleConfirmOnboarding}
          onCancel={() => setShowOnboarding(false)}
        />
      )}

      {selectedCandidate && (
        <CandidateDetail
          candidate={selectedCandidate}
          job={selectedJob}
          onClose={() => setSelectedCandidate(null)}
          onFeedback={(type) => console.log('Feedback:', type)}
          onCandidateUpdate={(updated) => setSelectedCandidate(updated)}
        />
      )}

      {showShortlist && (
        <ShortlistReview
          candidates={shortlistCandidates}
          onConfirm={handleConfirmShortlist}
          onClose={() => setShowShortlist(false)}
        />
      )}

      {showFeedback && (
        <FeedbackModal
          shortlistSize={shortlistCandidates.length}
          onComplete={handleFeedbackComplete}
          onSkip={handleFeedbackComplete}
        />
      )}
    </div>
  );
}
