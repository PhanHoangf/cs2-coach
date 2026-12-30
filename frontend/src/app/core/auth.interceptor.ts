import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { ApiService } from './api.service';

/** Any 401 from the API means the Steam sign-in is gone: go back to the wall. */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const api = inject(ApiService);
  return next(req).pipe(
    catchError((e: unknown) => {
      const unauthorized = e instanceof HttpErrorResponse && e.status === 401;
      if (unauthorized && req.url.startsWith('/api') && req.url !== '/api/auth/status') api.signedOut();
      return throwError(() => e);
    }),
  );
};
