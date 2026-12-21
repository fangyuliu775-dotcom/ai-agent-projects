from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class ResumeData(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class PersonalInfo(ResumeData):
    name: str | None
    email: str | None
    phone: str | None
    location: str | None
    linkedin: str | None
    website: str | None


class Education(ResumeData):
    school: str | None
    major: str | None
    degree: str | None
    start_date: str | None
    end_date: str | None
    gpa: str | None
    relevant_coursework: list[str]


class Experience(ResumeData):
    company: str | None
    position: str | None
    start_date: str | None
    end_date: str | None
    description: list[str]


class Project(ResumeData):
    name: str | None
    role: str | None
    start_date: str | None
    end_date: str | None
    description: list[str]
    technologies: list[str]


class Certification(ResumeData):
    name: str | None
    issuer: str | None
    date: str | None


class Award(ResumeData):
    name: str | None
    issuer: str | None
    date: str | None
    description: str | None


class Language(ResumeData):
    name: str | None
    proficiency: str | None


class AdditionalSection(ResumeData):
    title: str | None
    content: list[str]


class ResumeProfile(ResumeData):
    personal_info: PersonalInfo
    summary: str | None
    education: list[Education]
    experience: list[Experience]
    projects: list[Project]
    skills: list[str]
    certifications: list[Certification]
    awards: list[Award]
    languages: list[Language]
    additional_sections: list[AdditionalSection]


class ResumeParseResponse(BaseModel):
    success: Literal[True] = True
    data: ResumeProfile
    warnings: list[str] = Field(default_factory=list)
