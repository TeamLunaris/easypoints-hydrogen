interface ApiErrorParams {
  message?: string | null;
  endpoint: string;
  response: Response;
}

/**
 * Thrown when the loyalty API responds with a 5xx (server) error.
 */
export class EasyPointsClientError extends Error {
  endpoint: string;
  response: Response;

  private static getDefaultErrorMessage(endpoint: string, response: Response) {
    return `API request to ${endpoint} failed with status ${response.status} (${response.statusText})`;
  }

  constructor({ message = null, endpoint, response }: ApiErrorParams) {
    super(
      `[easyPoints] ${message ?? EasyPointsClientError.getDefaultErrorMessage(endpoint, response)}`,
    );

    this.endpoint = endpoint;
    this.response = response;
  }
}
