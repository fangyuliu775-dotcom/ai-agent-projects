from career import CareerUploadGuard, router as career_router
from coach import router as coach_router
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

from chrome_bridge import MemoryBridge, create_bridge_router
from matching.routes import make_router
from resume.attachments import router as attachments_router
from resume.errors import ResumeError
from resume.extract import extract_doc_text, extract_docx_text, extract_pdf_text
from resume.profile_routes import router as profile_router
from resume.schemas import ResumeParseResponse
from resume.upload import MAX_FILE_MB, read_resume_upload
from resume.workflow import parse_resume_text


app = FastAPI(title="ApplyMate")
app.add_middleware(CareerUploadGuard)
app.include_router(profile_router)
app.include_router(attachments_router)
app.include_router(career_router)
app.include_router(coach_router)
bridge_state = MemoryBridge()
app.include_router(create_bridge_router(bridge_state))
app.include_router(make_router(bridge_state))
RESUME_EXTRACTORS = {"pdf": extract_pdf_text, "docx": extract_docx_text, "doc": extract_doc_text}


@app.get("/api/health", tags=["服务状态"])
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.exception_handler(ResumeError)
async def resume_error_response(request: Request, exc: ResumeError) -> JSONResponse:
    error: dict[str, str | list[dict[str, str]]] = {"code": exc.code, "message": str(exc)}
    if exc.details is not None:
        error["details"] = exc.details
    return JSONResponse(status_code=exc.status_code, content={"success": False, "error": error})


@app.post(
    "/api/resume/parse",
    response_model=ResumeParseResponse,
    description=f"上传一份 PDF、DOCX 或 DOC 简历（macOS 支持 DOC），文件大小不超过 {MAX_FILE_MB} MB。",
    responses={
        400: {"description": "上传请求格式错误"},
        413: {"description": f"文件超过 {MAX_FILE_MB} MB 大小限制"},
        415: {"description": "不支持的文件类型"},
        422: {"description": "无法从文件提取简历文本"},
        502: {"description": "模型调用或模型输出校验失败"},
        503: {"description": "模型未配置或 DOC 转换工具不可用"},
    },
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "multipart/form-data": {
                    "schema": {
                        "type": "object",
                        "required": ["file"],
                        "properties": {"file": {"type": "string", "format": "binary"}},
                    }
                }
            },
        }
    },
)
async def parse_resume(request: Request) -> ResumeParseResponse:
    extension, content = await read_resume_upload(request)
    text = await run_in_threadpool(RESUME_EXTRACTORS[extension], content)
    del content
    profile = await run_in_threadpool(parse_resume_text, text)
    return ResumeParseResponse(data=profile)
