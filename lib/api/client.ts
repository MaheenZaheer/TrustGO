type ApiResult<T> =
  | { success: true; data: T }
  | { success: false; error: { code: string; message: string } };

export async function readApiResponse<T>(response: Response): Promise<T> {
  let result: ApiResult<T>;
  try {
    result = (await response.json()) as ApiResult<T>;
  } catch {
    throw new Error("The server returned an invalid response.");
  }

  if (!response.ok || !result.success) {
    throw new Error(
      !result.success && result.error?.message
        ? result.error.message
        : "The request could not be completed."
    );
  }

  return result.data;
}
