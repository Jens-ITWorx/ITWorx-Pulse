package dashboard

import (
	"errors"
	"github.com/jackc/pgx/v5/pgconn"
)

func mapDatabaseError(err error) error {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" {
		return ErrConflict
	}
	return err
}
