import axios, { AxiosError } from 'axios';
import {
  GenerateTestRequest,
  GenerateTestResponse,
  ExecuteTestRequest,
  ExecuteTestResponse,
  ExecutionLogsResponse,
  MCPHealthResponse,
} from '@/types/api';

// The app and the API share one address, which the session cookie needs. Vite passes /api on in development
const API_BASE_URL = '/api';

// The execute calls respond when the run has finished, including healing and its retry
const EXECUTION_TIMEOUT_MS = 15 * 60 * 1000;

let onAccessChanged = () => {};
/** Called when the session has ended or the rights of the user have changed. */
export const setAccessChangedHandler = (handler: () => void) => (onAccessChanged = handler);

const ACCESS_CODES = ['signed-out', 'password-change-needed', 'not-allowed'];
export const reportAccessProblem = (error: AxiosError) => {
  if (ACCESS_CODES.includes((error.response?.data as { code?: string } | undefined)?.code || '')) onAccessChanged();
  return Promise.reject(error);
};

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  // Default timeout 60s for potentially long-running LLM + MCP operations
  timeout: 60000,
  headers: {
    'Content-Type': 'application/json',
  },
});

apiClient.interceptors.response.use(undefined, reportAccessProblem);

// Error handler
const handleError = (error: AxiosError) => {
  const message =
    error.response?.data instanceof Object
      ? (error.response.data as Record<string, string>).error ||
        (error.response.data as Record<string, string>).message ||
        'An error occurred'
      : error.message;

  console.error('API Error:', {
    status: error.response?.status,
    message,
  });

  const problems = (error.response?.data as { problems?: string[] } | undefined)?.problems;
  return Object.assign(new Error(message), { problems });
};

export const apiService = {
  /**
   * Check MCP health status
   */
  async checkMcpHealth(): Promise<MCPHealthResponse> {
    try {
      const response = await apiClient.get<MCPHealthResponse>('/health');
      return response.data;
    } catch (error) {
      throw handleError(error as AxiosError);
    }
  },

  /**
   * Generate test script from test steps
   */
  async generateTest(request: GenerateTestRequest): Promise<GenerateTestResponse> {
    try {
      // Generate tests can be slow (LLM + MCP). Use extended timeout for this call.
      const response = await apiClient.post<GenerateTestResponse>('/generate-test', request, {
        timeout: 120000,
      });
      return response.data;
    } catch (error) {
      throw handleError(error as AxiosError);
    }
  },

  /**
   * Execute a test script
   */
  async executeTest(request: ExecuteTestRequest): Promise<ExecuteTestResponse> {
    try {
      const response = await apiClient.post<ExecuteTestResponse>('/execute', request, {
        timeout: EXECUTION_TIMEOUT_MS,
      });
      return response.data;
    } catch (error) {
      throw handleError(error as AxiosError);
    }
  },

  /**
   * Execute a pasted script
   */
  async executeScript<T>(request: { script: string; url: string }): Promise<T> {
    return apiService.post<T>('/scripts/execute', request, EXECUTION_TIMEOUT_MS);
  },

  /**
   * Get execution result by ID
   */
  async getExecutionResult(id: string): Promise<ExecuteTestResponse> {
    try {
      const response = await apiClient.get<ExecuteTestResponse>(`/execution/${id}`);
      return response.data;
    } catch (error) {
      throw handleError(error as AxiosError);
    }
  },

  /**
   * Get execution logs by ID
   */
  async getExecutionLogs(id: string): Promise<ExecutionLogsResponse> {
    try {
      const response = await apiClient.get<ExecutionLogsResponse>(`/execution/${id}/logs`);
      return response.data;
    } catch (error) {
      throw handleError(error as AxiosError);
    }
  },

  /**
   * Test Jira connection
   */
  async testJiraConnection(): Promise<{ success: boolean; message: string }> {
    try {
      const response = await apiClient.post<{ success: boolean; message: string }>(
        '/jira/test-connection',
        {}
      );
      return response.data;
    } catch (error) {
      throw handleError(error as AxiosError);
    }
  },

  /**
   * Generic GET method for any endpoint
   */
  async get<T>(path: string, params?: Record<string, string | undefined>): Promise<T> {
    try {
      return (await apiClient.get<T>(path, { params })).data;
    } catch (error) {
      throw handleError(error as AxiosError);
    }
  },

  async patch<T>(path: string, data: unknown): Promise<T> {
    try {
      return (await apiClient.patch<T>(path, data)).data;
    } catch (error) {
      throw handleError(error as AxiosError);
    }
  },

  /**
   * Generic POST method for any endpoint
   */
  async post<T>(path: string, data: unknown, timeout = 120000): Promise<T> {
    try {
      const response = await apiClient.post<T>(path, data, {
        timeout,
      });
      return response.data;
    } catch (error) {
      throw handleError(error as AxiosError);
    }
  },
};
